import type { ReactNode } from 'react'
import { Button } from '../ui'

export function FilterChips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-xs text-ink-2">{label}:</span>
      {options.map((option) => (
        <Button key={option.value} size="sm" variant={option.value === value ? 'primary' : 'outline'} aria-pressed={option.value === value} onClick={() => onChange(option.value)}>
          {option.label}
        </Button>
      ))}
    </div>
  )
}

export function SearchSortBar<S extends string>({
  searchLabel,
  placeholder,
  search,
  onSearch,
  sort,
  sortOptions,
  onSort,
}: {
  searchLabel: string
  placeholder: string
  search: string
  onSearch: (value: string) => void
  sort?: S
  sortOptions?: { value: S; label: string }[]
  onSort?: (value: S) => void
}) {
  return (
    <div className="mt-3 flex flex-wrap gap-3">
      <input type="search" aria-label={searchLabel} placeholder={placeholder} value={search} onChange={(e) => onSearch(e.target.value)} className="min-w-60 flex-1" />
      {sortOptions && sort && onSort && (
        <select aria-label="Sort by" value={sort} onChange={(e) => onSort(e.target.value as S)}>
          {sortOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      )}
    </div>
  )
}

export function Mono({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <span className="font-mono text-xs" title={title}>
      {children}
    </span>
  )
}

export function Sub({ children }: { children: ReactNode }) {
  return <div className="text-xs text-ink-2">{children}</div>
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>
}
