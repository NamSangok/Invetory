@echo off
chcp 65001 > nul
title [JMT] 재고관리 대시보드

cd /d "%~dp0"
echo ========================================================
echo   [JMT] 자재 및 완제품 재고관리 시스템을 실행합니다...
echo ========================================================
echo.
echo 브라우저(대시보드)를 실행합니다...
start "" "http://localhost:8000"

python -m uvicorn main:app --host 0.0.0.0 --port 8000
pause