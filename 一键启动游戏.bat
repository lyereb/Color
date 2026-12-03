@echo off
chcp 65001 >nul
title 色块大战 2V2 - 一键启动服务

echo ==================================================
echo      色块大战 2V2 手机端 H5 涂色竞技小游戏
echo ==================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js (建议 v18+): https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/2] 首次运行，正在自动安装运行依赖...
  call npm.cmd install
  if %errorlevel% neq 0 (
    echo [错误] 依赖安装失败，请检查网络连接。
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [2/2] 正在构建生产版前端页面...
  call npm.cmd run build
)

echo.
echo 正在启动单端口 H5 + 2V2 联机房间服务 (默认端口 3000)...
echo 启动后，确保手机与电脑连在同一 Wi-Fi，用手机浏览器打开下方局域网地址即可开玩！
echo.
call npm.cmd run start
pause
