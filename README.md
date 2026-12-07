# 色块大战 3V3 单人试玩版

解压 `Color-solo.zip` 后，在浏览器打开 `index.html` 即可离线试玩。请保留解压后的 `assets` 和 `sprites` 目录。

- **单人 3V3**由 1 名玩家和 5 个 Bot 参加。60 秒内通过踩踏、射击和夺旗涂色，结束时按双方已涂色地块的占比结算。
- **占领点加成**：角色和 Bot 均为 150 HP。站在己方旗点控制的平台上时，移动速度提升 10%，换弹速度提升 50%。
- **武器沙盒**可以随时切换 6 把武器。右侧的 Bot 被击倒后约 1.25 秒复活，左侧练习地块每 6 秒循环变色。
- **PC 操作**用 `A` / `D` 或左右方向键移动，`空格` / `W` / `↑` 跳跃。武器自动开火，炸弹充满后按 `E` / `J` / `左 Shift` 投掷。沙盒中按 `1`–`6` 切换武器。
- **手机操作**默认横屏显示，竖屏窗口会自动旋转游戏画面。使用左侧摇杆和右侧的跳跃、炸弹按钮。

## 从源码运行和打包

```bash
npm ci
npm run dev
```

运行 `npm run build` 生成 `dist/`。构建完成后可以直接打开 `dist/index.html`，或运行 `npm start` 通过本机的 3000 端口预览。Windows 也可以双击 `一键启动游戏.bat` 构建并启动预览。

Windows 运行 `打包游戏.cmd --no-pause` 生成离线试玩包 `release/Color-solo.zip`。发布单人 3V3 时，运行 `打包游戏.cmd --production --no-pause` 生成正式环境包 `release/Color-solo-production.zip`，内含正式统计脚本和单人对局。解压后上传根目录的静态文件即可。

运行 `npm run test:sandbox` 验证武器、Bot 刷新、地块变色和单人回合规则。
