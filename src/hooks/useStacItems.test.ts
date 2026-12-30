import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const pending = vi.hoisted(() => new Map<string, (item: unknown) => void>())

vi.mock('services/StacService', () => ({
  stacService: {
    fetchStacItem: (path: string) => new Promise(resolve => pending.set(path, resolve)),
  },
}))

import { useStacItems } from './useStacItems'

const record = (title: string) => ({ properties: { title } })

describe('useStacItems', () => {
  it('gives the records once loaded, and keeps them while others load', async () => {
    const { result, rerender } = renderHook(({ paths }) => useStacItems(paths), { initialProps: { paths: ['a.json', 'b.json'] } })
    expect(result.current.size).toBe(0)
    await act(async () => {
      pending.get('a.json')!(record('A'))
      pending.get('b.json')!(null)
    })
    expect(result.current.get('a.json')).toEqual(record('A'))
    expect(result.current.get('b.json')).toBeNull()

    rerender({ paths: ['a.json', 'c.json'] })
    expect(result.current.get('a.json')).toEqual(record('A'))
    await act(async () => {
      pending.get('a.json')!(record('A'))
      pending.get('c.json')!(record('C'))
    })
    expect(result.current.get('c.json')).toEqual(record('C'))
  })

  it('ignores a load that ends after its paths changed', async () => {
    const { result, rerender } = renderHook(({ paths }) => useStacItems(paths), { initialProps: { paths: ['d.json'] } })
    const first = pending.get('d.json')!
    rerender({ paths: [] })
    await act(async () => first(record('D')))
    expect(result.current.size).toBe(0)
  })
})
