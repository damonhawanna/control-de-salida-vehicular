@echo off
cd /d "%~dp0"
echo Instalando dependencias (si faltan)...
python -m pip install -r requirements.txt >nul
echo.
echo Iniciando Sistema de Salida de Vehiculos...
echo Abra en este equipo: http://localhost:5000
echo En red local: http://SU_IP:5000
echo.
python app.py
pause
