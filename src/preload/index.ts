import { contextBridge, ipcRenderer } from 'electron'
import { createApi } from './create-api'

contextBridge.exposeInMainWorld('outreachmaxx', createApi(ipcRenderer))
