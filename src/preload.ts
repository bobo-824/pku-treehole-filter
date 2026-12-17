import { contextBridge, ipcRenderer } from 'electron';
import type { TreeholeApi } from './shared/types';

const api: TreeholeApi = {
  getStatus: () => ipcRenderer.invoke('treehole:get-status'),
  openLogin: () => ipcRenderer.invoke('treehole:open-login'),
  updateNow: () => ipcRenderer.invoke('treehole:update-now'),
  getDashboard: () => ipcRenderer.invoke('treehole:get-dashboard'),
  getReports: () => ipcRenderer.invoke('treehole:get-reports'),
  getReport: (key) => ipcRenderer.invoke('treehole:get-report', key),
  getSettings: () => ipcRenderer.invoke('treehole:get-settings'),
  saveSettings: (settings) => ipcRenderer.invoke('treehole:save-settings', settings),
  openPost: (pid) => ipcRenderer.invoke('treehole:open-post', pid),
  onReportCreated: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, key: string): void => callback(key);
    ipcRenderer.on('treehole:report-created', listener);
    return () => ipcRenderer.removeListener('treehole:report-created', listener);
  },
  onStatusChanged: (callback) => {
    const listener = (_event: Electron.IpcRendererEvent, status: Parameters<typeof callback>[0]): void =>
      callback(status);
    ipcRenderer.on('treehole:status', listener);
    return () => ipcRenderer.removeListener('treehole:status', listener);
  },
};

contextBridge.exposeInMainWorld('treehole', api);
