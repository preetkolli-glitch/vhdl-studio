@echo off
cd /d "%~dp0"
if not exist dist (
  echo Building VHDL Studio offline bundle...
  call npm run build
)
echo Starting VHDL Studio at http://127.0.0.1:4173
start "" http://127.0.0.1:4173
node server.mjs
