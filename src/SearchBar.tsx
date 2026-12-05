import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { groupLabel, type SearchGroup, type SearchHit } from '../shared/search'
import { track } from './analytics'

export function SearchBar({
  query,
  groups,
  onQuery,
  onChoose,
  onRefresh,
}: {
  query: string
  groups: SearchGroup[]
  onQuery: (value: string) => void
  onChoose: (hit: SearchHit) => void
  onRefresh: () => void
}) {
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const listId = useId()
  const hits = useMemo(() => groups.flatMap((group) => group.hits), [groups])
  const indexByHit = useMemo(() => {
    const indexes = new Map<SearchHit, number>()
    hits.forEach((hit, index) => indexes.set(hit, index))
    return indexes
  }, [hits])
  const visible = open && query.trim().length > 0
  const current = hits[active] ?? null

  useEffect(() => {
    setActive(0)
  }, [query])

  useEffect(() => {
    if (!visible || !current) return
    document.getElementById(optionId(listId, current))?.scrollIntoView({ block: 'nearest' })
  }, [active, current, listId, visible])

  useEffect(() => {
    if (!visible) return
    function onPointer(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [visible])

  function move(delta: number) {
    if (hits.length === 0) return
    setActive((index) => (index + delta + hits.length) % hits.length)
  }

  function choose(hit: SearchHit) {
    track('search_submitted', { tab: hit.tab })
    onChoose(hit)
    setOpen(false)
  }

  return (
    <div className="universal-search" ref={root}>
      <input
        type="search"
        role="combobox"
        aria-label="Search every tab"
        aria-expanded={visible}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={visible && current ? optionId(listId, current) : undefined}
        placeholder="Search every tab"
        value={query}
        onChange={(event) => {
          onQuery(event.target.value)
          setOpen(true)
        }}
        onFocus={() => {
          setOpen(true)
          onRefresh()
        }}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown') {
            event.preventDefault()
            if (!visible) {
              setOpen(true)
              setActive(0)
              return
            }
            move(1)
          } else if (event.key === 'ArrowUp') {
            event.preventDefault()
            setOpen(true)
            move(visible ? -1 : 0)
          } else if (event.key === 'Enter' && visible && current) {
            event.preventDefault()
            choose(current)
          } else if (event.key === 'Escape') {
            setOpen(false)
          }
        }}
      />
      {visible && (
        <div className="universal-search-menu" id={listId} role="listbox" aria-label="Search results">
          {groups.length === 0 && <p className="empty">No matches</p>}
          {groups.map((group) => (
            <section key={group.tab}>
              <h3>{groupLabel(group.tab, group.hits.length, group.total)}</h3>
              <ul className="universal-search-group">
                {group.hits.map((hit) => {
                  const index = indexByHit.get(hit) ?? -1
                  const selected = index === active
                  return (
                    <li key={hit.id}>
                      <button
                        type="button"
                        id={optionId(listId, hit)}
                        role="option"
                        aria-selected={selected}
                        className={selected ? 'universal-search-hit active' : 'universal-search-hit'}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => choose(hit)}
                      >
                        <strong>{hit.title}</strong>
                        {hit.detail && <span>{hit.detail}</span>}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}

function optionId(listId: string, hit: SearchHit): string {
  return `${listId}-${hit.tab}-${encodeURIComponent(hit.id)}`
}
