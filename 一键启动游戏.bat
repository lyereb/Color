@echo off
chcp 65001 >nul
setlocal
pushd "%~dp0" || exit /b 1
title 色块大战 3V3 - 本地网页预览

echo ==================================================
echo      色块大战 3V3 手机端 H5 涂色竞技小游戏
echo ==================================================
echo.

where node >nul 2>nul || goto missing_node

if exist "node_modules\.bin\vite.cmd" goto build
echo [1/2] 首次运行，正在安装依赖...
call npm.cmd ci || goto failed

:build
echo [2/2] 正在构建网页...
call npm.cmd run build || goto failed

echo.
echo 正在启动网页预览。请打开 http://localhost:3000/
echo.
call npm.cmd run start || goto failed
popd
exit /b 0

:missing_node
echo [错误] 未检测到 Node.js，请先安装 Node.js 18 或更新版本 https://nodejs.org/

:failed
popd
pause
exit /b 1
