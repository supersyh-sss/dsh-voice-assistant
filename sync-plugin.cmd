@echo off
REM ============================================================
REM  dsh-voice-assistant 开发同步脚本（Windows）
REM  将本目录源码同步到 dsh web profile 的部署位置。
REM  Windows 的 "untrusted mount point" 安全策略禁止穿越指向
REM  用户目录的 junction/symlink，因此本插件采用「复制式部署」：
REM  pnpm 不再管理 dsh-voice-assistant 依赖（见 profile/package.json），
REM  修改源码后运行本脚本即可生效，然后重启 dsh web。
REM ============================================================

setlocal
set "SRC=%~dp0"
set "DST=%USERPROFILE%\.dsh\profiles\web\node_modules\dsh-voice-assistant"

REM 去除 SRC 结尾反斜杠，避免 "path\" 中的 \" 转义引号导致参数错乱
if "%SRC:~-1%"=="\" set "SRC=%SRC:~0,-1%"

if not exist "%DST%" (
  echo [ERROR] 未找到部署目录：%DST%
  echo         请确认 dsh web profile 存在。
  exit /b 1
)

robocopy "%SRC%" "%DST%" /E /MIR /NFL /NDL /NJH /NJS /NP /XD node_modules .git .codebuddy
if %ERRORLEVEL% GEQ 8 (
  echo [ERROR] 同步失败（robocopy code %ERRORLEVEL%）
  exit /b 1
)

echo [OK] 已同步到 %DST%
echo      请重启 dsh web 使改动生效。
exit /b 0
