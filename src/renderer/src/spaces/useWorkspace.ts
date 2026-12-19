import { createContext, useContext } from 'react'
import type { Contact, Destination, Filters, Mode, Page, Space, Workspace } from './model'

export interface Feedback {
  text: string
  action?: string
  run?: () => void
}
export interface SearchRun {
  spaceId: string
  batchId: string
  initial?: number
  total: number
  seen: number
}
export interface Review {
  live?: import('./useConnected').LiveControls
  data: Workspace
  space: Space
  route: Destination
  go: (target: Destination | Page) => void
  update: (fn: (data: Workspace) => Workspace) => void
  change: (fn: (space: Space) => Space) => void
  patch: (id: string, patch: Partial<Contact>) => void
  notify: (note?: Feedback) => void
  search: (
    filters: Filters,
    size: number,
    mode: Mode,
    continuation?: {
      appendTo?: string
      deeper?: boolean
      refresh?: boolean
      criteria?: import('../../../preload/reach').ReachCriteria
    }
  ) => void
  running?: SearchRun
  stop: () => void
}
export const Context = createContext<Review | null>(null)
export function useWorkspace(): Review {
  const value = useContext(Context)
  if (!value) throw Error('Open a workspace before using Spaces.')
  return value
}
