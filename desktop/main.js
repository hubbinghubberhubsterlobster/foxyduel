// Foxyduel für Windows: lädt dieselbe Oberfläche wie Web und Android.
const {app, BrowserWindow, shell} = require('electron');
const path = require('path');

function create(){
  const win = new BrowserWindow({
    width: 520, height: 920, minWidth: 380, minHeight: 600,
    backgroundColor: '#0E1020', autoHideMenuBar: true, title: 'Foxyduel',
    // webSecurity aus, damit die Kartendatenbank ohne CORS-Proxy geladen werden kann
    webPreferences: {contextIsolation: true, webSecurity: false}
  });
  win.loadFile(path.join(__dirname, 'www', 'index.html'));
  win.webContents.setWindowOpenHandler(({url}) => { shell.openExternal(url); return {action: 'deny'}; });
}
app.whenReady().then(create);
app.on('window-all-closed', () => app.quit());
