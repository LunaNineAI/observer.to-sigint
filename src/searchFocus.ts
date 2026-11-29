import { useEffect } from 'react'

export function useScrollToSearch(focusId: string | null | undefined) {
  useEffect(() => {
    if (!focusId) return
    let highlighted: HTMLElement | null = null
    const mark = () => {
      const node = document.querySelector(`[data-search-id="${CSS.escape(focusId)}"]`)
      if (!(node instanceof HTMLElement)) return false
      highlighted?.classList.remove('search-target')
      highlighted = node
      node.classList.add('search-target')
      node.scrollIntoView({ block: 'center' })
      return true
    }
    if (mark()) return () => highlighted?.classList.remove('search-target')
    const observer = new MutationObserver(() => {
      if (mark()) observer.disconnect()
    })
    observer.observe(document.body, { childList: true, subtree: true })
    const giveUp = window.setTimeout(() => observer.disconnect(), 8000)
    return () => {
      observer.disconnect()
      window.clearTimeout(giveUp)
      highlighted?.classList.remove('search-target')
    }
  }, [focusId])
}
