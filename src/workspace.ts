import type { Workspace } from './api'

export function storedWorkspaceId(): string | null {
  if (typeof localStorage === 'undefined') return null
  return localStorage.getItem('observer.org')
}

export function writeWorkspace(accountId: string, workspaceId: string): void {
  if (typeof localStorage === 'undefined') return
  if (!workspaceId || workspaceId === accountId) localStorage.removeItem('observer.org')
  else localStorage.setItem('observer.org', workspaceId)
}

export function operableWorkspaces(workspaces: Workspace[] | undefined): Workspace[] {
  return (workspaces ?? []).filter((workspace) => workspace.role === 'owner' || workspace.role === 'operator')
}

export function isViewerOnly(workspaces: Workspace[] | undefined): boolean {
  const listed = workspaces ?? []
  return listed.length > 0 && listed.every((workspace) => workspace.role === 'viewer')
}
