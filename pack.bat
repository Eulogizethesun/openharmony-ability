@echo off
rem Aggregate native_ability + plugins into a single ability.har (@ylong-rs/ohrs-ability).
rem See scripts/pack-aggregate.mjs for the staging + import-rewrite logic.
node "%~dp0scripts/pack-aggregate.mjs" %*
if errorlevel 1 exit /b 1
