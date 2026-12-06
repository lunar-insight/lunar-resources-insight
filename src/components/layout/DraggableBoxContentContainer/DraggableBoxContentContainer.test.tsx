vi.mock('hooks/useMouseTrackingControl', () => ({
  useMouseTrackingControl: vi.fn(),
}))

const position = vi.hoisted(() => ({ initial: null as { x: number; y: number } | null }))

vi.mock('hooks/useInitialPosition', () => ({
  useInitialPosition: () => position.initial,
}))

vi.mock('utils/ZIndexProvider', () => ({
  useZIndex: () => ({
    bringToFront: vi.fn(),
    getZIndex: () => 1000,
    registerModal: vi.fn(),
    unregisterModal: vi.fn(),
  }),
}))

import { act, fireEvent, render } from '@testing-library/react'
import { useMouseTrackingControl } from 'hooks/useMouseTrackingControl'
import { DraggableBoxContentContainer } from './DraggableBoxContentContainer'

const boundaryRef = { current: document.createElement('div') } as React.RefObject<HTMLDivElement>

function renderBox() {
  const { container } = render(
    <DraggableBoxContentContainer isOpen={true} onClose={vi.fn()} boundaryRef={boundaryRef}>
      <p>content</p>
    </DraggableBoxContentContainer>
  )
  return container.firstChild as HTMLElement
}

function lastShouldDisable() {
  const calls = vi.mocked(useMouseTrackingControl).mock.calls
  return calls[calls.length - 1][0]
}

let observed: Element[] = []
let resizeCallback: (() => void) | null = null

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resizeCallback = callback }
    observe = vi.fn((element: Element) => { observed.push(element) })
    unobserve = vi.fn()
    disconnect = vi.fn()
  })
})

afterAll(() => {
  vi.unstubAllGlobals()
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(useMouseTrackingControl).mockClear()
  observed = []
  resizeCallback = null
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  position.initial = null
})

// ─── Clamping inside the boundary ─────────────────────────────────────────────

describe('clamping inside the boundary', () => {
  let dialogHeight = 100

  beforeEach(() => {
    dialogHeight = 100
    position.initial = { x: 100, y: 400 }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const height = this === boundaryRef.current ? 600 : dialogHeight
      const width = this === boundaryRef.current ? 1000 : 400
      return { x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) }
    })
  })

  // A browser calls back only for an element it observes.
  function resize(element: Element) {
    act(() => { if (observed.includes(element)) resizeCallback?.() })
    act(() => { vi.advanceTimersByTime(0) })
  }

  it('observes both the boundary and the window', () => {
    const box = renderBox()
    expect(observed).toContain(boundaryRef.current)
    expect(observed).toContain(box)
  })

  it('moves a window that grows past the boundary back inside, without a hover', () => {
    const box = renderBox()
    expect(box.style.transform).toBe('translate(100px, 400px)')

    dialogHeight = 300
    resize(box)
    expect(box.style.transform).toBe('translate(100px, 300px)')
  })

  it('returns a window to its place when it shrinks again', () => {
    const box = renderBox()
    dialogHeight = 300
    resize(box)
    dialogHeight = 100
    resize(box)
    expect(box.style.transform).toBe('translate(100px, 400px)')
  })
})

// ─── Hover-driven scan pause, with the border-jitter grace window ─────────────

describe('hover-driven scan pause', () => {
  it('does not disable tracking before the mouse enters the box', () => {
    renderBox()
    expect(lastShouldDisable()).toBe(false)
  })

  it('disables tracking as soon as the mouse enters the box', () => {
    const box = renderBox()
    act(() => { fireEvent.mouseEnter(box) })
    expect(lastShouldDisable()).toBe(true)
  })

  it('keeps tracking disabled through a brief leave/re-enter pair at the border', () => {
    const box = renderBox()
    act(() => { fireEvent.mouseEnter(box) })
    act(() => { fireEvent.mouseLeave(box) })
    act(() => { vi.advanceTimersByTime(60) }) // still inside the grace window
    act(() => { fireEvent.mouseEnter(box) })
    act(() => { vi.advanceTimersByTime(200) }) // well past it now
    expect(lastShouldDisable()).toBe(true)
  })

  it('re-enables tracking once the mouse has actually left for longer than the grace window', () => {
    const box = renderBox()
    act(() => { fireEvent.mouseEnter(box) })
    act(() => { fireEvent.mouseLeave(box) })
    act(() => { vi.advanceTimersByTime(150) })
    expect(lastShouldDisable()).toBe(false)
  })

  it('does not disable tracking again if the mouse leaves before the grace window elapses', () => {
    const box = renderBox()
    act(() => { fireEvent.mouseEnter(box) })
    act(() => { fireEvent.mouseLeave(box) })
    act(() => { vi.advanceTimersByTime(60) })
    act(() => { fireEvent.mouseEnter(box) })
    act(() => { fireEvent.mouseLeave(box) })
    act(() => { vi.advanceTimersByTime(60) })
    // The second mouseleave started a fresh grace window; only 60ms of it has elapsed.
    expect(lastShouldDisable()).toBe(true)
    act(() => { vi.advanceTimersByTime(100) })
    expect(lastShouldDisable()).toBe(false)
  })
})
