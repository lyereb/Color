import type { PlayerInput } from '@shared/types';

const PLAY_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'Space', 'KeyA', 'KeyD', 'KeyW', 'KeyE', 'KeyJ', 'ShiftLeft',
]);

/**
 * 极速低延迟双指多点触控 + PC 键盘统一输入控制器
 * - 极小死区 (3px) + 快速满速曲线，手指微动即刻满速响应，零拖拽粘滞
 * - 摇杆与跳跃/炸弹按 touch.identifier 严格隔离，支持一边急转一边二段跳+爆浆
 */
export class TouchController {
  private joyTouchId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyMoveX = 0;
  private joyActive = false;

  private touchJump = false;
  private touchBomb = false;

  private keys = new Set<string>();

  private joyZone: HTMLElement | null = null;
  private joyBase: HTMLElement | null = null;
  private joyKnob: HTMLElement | null = null;
  private jumpBtn: HTMLElement | null = null;
  private bombBtn: HTMLElement | null = null;
  private controlListeners?: AbortController;

  constructor(private readonly onInteract?: () => void) {}

  public bindControls(
    joyZone: HTMLElement,
    joyBase: HTMLElement,
    joyKnob: HTMLElement,
    jumpBtn: HTMLElement,
    bombBtn: HTMLElement,
    isRotated: () => boolean = () => false,
    onWeaponShortcut?: (index: number) => void,
  ) {
    this.joyZone = joyZone;
    this.joyBase = joyBase;
    this.joyKnob = joyKnob;
    this.jumpBtn = jumpBtn;
    this.bombBtn = bombBtn;
    this.controlListeners?.abort();
    this.controlListeners = new AbortController();
    const { signal } = this.controlListeners;

    window.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
      const target = e.target;
      if (target instanceof HTMLElement && (target.isContentEditable || target.matches('input, select, textarea') ||
          (e.code === 'Space' && target.matches('button')))) return;

      if (onWeaponShortcut && /^[1-6]$/.test(e.key)) {
        e.preventDefault();
        if (!e.repeat) onWeaponShortcut(Number(e.key) - 1);
      } else if (PLAY_KEYS.has(e.code)) {
        if (e.code !== 'ShiftLeft') e.preventDefault();
        this.keys.add(e.code);
        this.onInteract?.();
      }
    }, { signal });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), { signal });
    window.addEventListener('blur', () => this.reset(), { signal });

    const maxRadius = 38;
    // 快速满速阈值：横向滑动 14px 即达满速，彻底消除“起步慢半拍”感觉
    const fullSpeedDx = 14;
    const joyPoint = (clientX: number, clientY: number) => {
      const rect = joyZone.getBoundingClientRect();
      return isRotated()
        ? { x: clientY - rect.top, y: rect.right - clientX }
        : { x: clientX - rect.left, y: clientY - rect.top };
    };

    const startJoy = (clientX: number, clientY: number, id: number) => {
      this.onInteract?.();
      this.joyTouchId = id;
      this.joyActive = true;
      const point = joyPoint(clientX, clientY);
      this.joyOriginX = point.x;
      this.joyOriginY = point.y;
      this.joyMoveX = 0;
      joyBase.style.left = `${this.joyOriginX}px`;
      joyBase.style.top = `${this.joyOriginY}px`;
      joyBase.classList.add('active');
      joyKnob.style.transform = 'translate3d(-50%, -50%, 0)';
    };

    const moveJoy = (clientX: number, clientY: number) => {
      if (!this.joyActive) return;
      const { x: curX, y: curY } = joyPoint(clientX, clientY);
      let dx = curX - this.joyOriginX;
      const dy = curY - this.joyOriginY;

      // 动态中心跟随：手指滑超范围时轻轻拉动底盘，防止反向折返时还要拖很远才能换向！
      const dist = Math.hypot(dx, dy);
      if (dist > maxRadius + 10) {
        const pull = dist - (maxRadius + 10);
        const angle = Math.atan2(dy, dx);
        this.joyOriginX += Math.cos(angle) * pull;
        this.joyOriginY += Math.sin(angle) * pull;
        joyBase.style.left = `${this.joyOriginX}px`;
        joyBase.style.top = `${this.joyOriginY}px`;
        dx = curX - this.joyOriginX;
      }

      const clamped = Math.min(maxRadius, dist);
      const angle = Math.atan2(dy, dx);
      const kx = Math.cos(angle) * clamped;
      const ky = Math.sin(angle) * clamped;
      joyKnob.style.transform = `translate3d(calc(-50% + ${kx}px), calc(-50% + ${ky}px), 0)`;

      if (Math.abs(dx) < 3) {
        this.joyMoveX = 0;
      } else {
        const raw = Math.sign(dx) * Math.min(1, Math.abs(dx) / fullSpeedDx);
        this.joyMoveX = raw;
      }
    };

    const endJoy = () => {
      this.joyTouchId = null;
      this.joyActive = false;
      this.joyMoveX = 0;
      joyBase.classList.remove('active');
      joyKnob.style.transform = 'translate3d(-50%, -50%, 0)';
    };

    joyZone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        if (this.joyTouchId !== null) return;
        const t = e.changedTouches[0];
        if (t) startJoy(t.clientX, t.clientY, t.identifier);
      },
      { passive: false }
    );

    joyZone.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === this.joyTouchId) {
            moveJoy(t.clientX, t.clientY);
            break;
          }
        }
      },
      { passive: false }
    );

    const onTouchEndJoy = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === this.joyTouchId) {
          endJoy();
          break;
        }
      }
    };
    joyZone.addEventListener('touchend', onTouchEndJoy);
    joyZone.addEventListener('touchcancel', onTouchEndJoy);

    // 鼠标拖拽模拟摇杆
    joyZone.addEventListener('mousedown', (e) => {
      startJoy(e.clientX, e.clientY, -1);
    }, { signal });
    window.addEventListener('mousemove', (e) => {
      if (this.joyTouchId === -1) moveJoy(e.clientX, e.clientY);
    }, { signal });
    window.addEventListener('mouseup', () => {
      if (this.joyTouchId === -1) endJoy();
    }, { signal });

    this.bindButton(jumpBtn, (pressed) => {
      this.touchJump = pressed;
      jumpBtn.classList.toggle('pressed', pressed);
    });

    this.bindButton(bombBtn, (pressed) => {
      this.touchBomb = pressed;
      bombBtn.classList.toggle('pressed', pressed);
    });
  }

  private bindButton(el: HTMLElement, onChange: (pressed: boolean) => void) {
    let activeTouchId: number | null = null;
    el.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onInteract?.();
        const t = e.changedTouches[0];
        if (t) {
          activeTouchId = t.identifier;
          onChange(true);
        }
      },
      { passive: false }
    );
    const finish = (e: TouchEvent) => {
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === activeTouchId) {
          activeTouchId = null;
          onChange(false);
          break;
        }
      }
    };
    el.addEventListener('touchend', finish);
    el.addEventListener('touchcancel', finish);

    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      this.onInteract?.();
      onChange(true);
    });
    el.addEventListener('mouseup', () => onChange(false));
    el.addEventListener('mouseleave', () => onChange(false));
  }

  public getInput(): PlayerInput {
    let kbX = 0;
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) kbX -= 1;
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) kbX += 1;

    const kbJump = this.keys.has('Space') || this.keys.has('ArrowUp') || this.keys.has('KeyW');
    const kbBomb = this.keys.has('KeyE') || this.keys.has('KeyJ') || this.keys.has('ShiftLeft');

    return {
      moveX: kbX !== 0 ? kbX : this.joyMoveX,
      jump: this.touchJump || kbJump,
      bomb: this.touchBomb || kbBomb,
    };
  }

  public reset() {
    this.joyTouchId = null;
    this.joyActive = false;
    this.joyMoveX = 0;
    this.touchJump = false;
    this.touchBomb = false;
    this.keys.clear();
    this.joyBase?.classList.remove('active');
    this.jumpBtn?.classList.remove('pressed');
    this.bombBtn?.classList.remove('pressed');
  }

  public unbindControls() {
    this.reset();
    this.controlListeners?.abort();
    this.controlListeners = undefined;
    this.joyZone = this.joyBase = this.joyKnob = this.jumpBtn = this.bombBtn = null;
  }
}
