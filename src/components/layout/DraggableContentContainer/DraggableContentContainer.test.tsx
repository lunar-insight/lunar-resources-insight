vi.mock('hooks/useMouseTrackingControl', () => ({
  useMouseTrackingControl: vi.fn(),
}))

const position = vi.hoisted(() => ({ initial: { x: 100, y: 400 } }))

vi.mock('hooks/useInitialPosition', () => ({
  useInitialPosition: () => position.initial,
}))

vi.mock('utils/ZIndexProvider', () => ({
  useZIndex: () => ({
    bringToFront: vi.fn(),
    getZIndex: () => 1000,
  }),
}))

import { act, render } from '@testing-library/react'
import { DraggableContentContainer } from './DraggableContentContainer'

const boundaryRef = { current: document.createElement('div') } as React.RefObject<HTMLDivElement>

let observed: Element[] = []
let resizeCallback: (() => void) | null = null
let dialogHeight = 100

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
  observed = []
  resizeCallback = null
  dialogHeight = 100
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const height = this === boundaryRef.current ? 600 : dialogHeight
    const width = this === boundaryRef.current ? 1000 : 400
    return { x: 0, y: 0, left: 0, top: 0, right: width, bottom: height, width, height, toJSON: () => ({}) }
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function renderWindow() {
  const { container } = render(
    <DraggableContentContainer title="Window" isOpen={true} onClose={vi.fn()} boundaryRef={boundaryRef}>
      <p>content</p>
    </DraggableContentContainer>
  )
  return container.firstChild as HTMLElement
}

// A browser calls back only for an element it observes.
function resize(element: Element) {
  act(() => { if (observed.includes(element)) resizeCallback?.() })
  act(() => { vi.advanceTimersByTime(0) })
}

describe('clamping inside the boundary', () => {
  it('observes both the boundary and the window', () => {
    const box = renderWindow()
    expect(observed).toContain(boundaryRef.current)
    expect(observed).toContain(box)
  })

  it('moves a window that grows past the boundary back inside, without a hover', () => {
    const box = renderWindow()
    expect(box.style.transform).toBe('translate(100px, 400px)')

    dialogHeight = 300
    resize(box)
    expect(box.style.transform).toBe('translate(100px, 300px)')
  })

  it('returns a window to its place when it shrinks again', () => {
    const box = renderWindow()
    dialogHeight = 300
    resize(box)
    dialogHeight = 100
    resize(box)
    expect(box.style.transform).toBe('translate(100px, 400px)')
  })
})
