import { act, fireEvent, render, screen } from '@testing-library/react'
import { Button, GridListItem } from 'react-aria-components'
import userEvent from '@testing-library/user-event'
import { GridListLayer, GridListLayerItem, handleNestedKeys } from './GridListLayerComponent'

const context = vi.hoisted(() => ({
  visibleLayers: new Set<string>(),
  visibleEntries: new Set<string>(),
  toggleEntryVisibility: vi.fn(),
  setLayerTicked: vi.fn(),
  moveMap: vi.fn(),
}))

vi.mock('utils/context/LayerContext', () => ({
  useLayerContext: () => context,
}))

beforeEach(() => {
  context.visibleLayers = new Set()
  context.visibleEntries = new Set()
  context.toggleEntryVisibility.mockReset()
  context.setLayerTicked.mockReset()
  context.moveMap.mockReset()
})

type Item = { id: string }

function renderItem(props: Partial<React.ComponentProps<typeof GridListLayerItem<Item>>> & {
  displayName: string
}) {
  const { displayName, ...rest } = props

  return render(
    <GridListLayer<Item> items={[{ id: 'layer-1' }]} aria-label="Layer Selection">
      {(item) => (
        <GridListLayerItem<Item>
          layerId={item.id}
          textValue={displayName}
          {...rest}
        >
          {displayName}
        </GridListLayerItem>
      )}
    </GridListLayer>
  )
}

// ─── Two-line title split ──────────────────────────────────────────────────

describe('title rendering', () => {
  it('splits displayName on the · separator into two lines', () => {
    renderItem({ displayName: 'Thorium Abundance · LP GRS' })

    expect(screen.getByText('Thorium Abundance')).toBeInTheDocument()
    expect(screen.getByText('LP GRS')).toBeInTheDocument()
  })

  it('renders a single line when displayName has no · separator', () => {
    renderItem({ displayName: 'Global Geological Map' })

    expect(screen.getByText('Global Geological Map')).toBeInTheDocument()
  })

  it('keeps the full displayName as the title attribute for the native tooltip', () => {
    renderItem({ displayName: 'Thorium Abundance · LP GRS' })

    expect(screen.getByTitle('Thorium Abundance · LP GRS')).toBeInTheDocument()
  })
})

// ─── Element / compound badge ──────────────────────────────────────────────

describe('badge rendering', () => {
  it('renders the element symbol when element is provided', () => {
    renderItem({ displayName: 'Thorium Abundance · LP GRS', element: 'thorium' })

    expect(screen.getByLabelText('thorium')).toHaveTextContent('Th')
  })

  it('renders the compound formula when compound is provided', () => {
    renderItem({ displayName: 'FeO Abundance · Clementine CNN', compound: 'feo' })

    expect(screen.getByLabelText('feo')).toHaveTextContent('FeO')
  })

  it('renders no badge when neither element nor compound is provided', () => {
    const { container } = renderItem({ displayName: 'Global Geological Map' })

    expect(container.querySelector('[class*="elBadge"]')).not.toBeInTheDocument()
  })
})

// ─── Row element order ──────────────────────────────────────────────────────
// The row reads left to right: drag handle, visibility checkbox, badge, title
// block, accordion trigger, remove button.

function isBefore(a: Element, b: Element): boolean {
  return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
}

describe('row element order', () => {
  it('places badge, title, accordion trigger and remove button in that order', () => {
    const { container } = renderItem({
      displayName: 'Thorium Abundance · LP GRS',
      element: 'thorium',
      accordionContent: <div>Accordion content</div>,
    })

    const badge = container.querySelector('[class*="elBadge"]')
    const titleBlock = container.querySelector('[class*="gridListItemHeaderItemText"]')
    const accordionTrigger = container.querySelector('[class*="gridListItemHeaderAccordionHeader"]')
    const removeWrapper = container.querySelector('[class*="gridListItemHeaderRemoveLayerWrapper"]')

    expect(badge).toBeTruthy()
    expect(titleBlock).toBeTruthy()
    expect(accordionTrigger).toBeTruthy()
    expect(removeWrapper).toBeTruthy()

    expect(isBefore(badge!, titleBlock!)).toBe(true)
    expect(isBefore(titleBlock!, accordionTrigger!)).toBe(true)
    expect(isBefore(accordionTrigger!, removeWrapper!)).toBe(true)
  })
})

// ─── Eye ────────────────────────────────────────────────────────────────────

describe('eye', () => {
  const eye = () => screen.getByRole('checkbox')

  it('shows and hides an entry with several maps, whatever its maps', async () => {
    context.visibleEntries = new Set(['chemical:thorium'])
    renderItem({ displayName: 'Thorium · 1 of 4 maps', layerId: 'thorium_grs', entryId: 'chemical:thorium' })
    expect(eye()).toBeChecked()
    await userEvent.click(eye())
    expect(context.toggleEntryVisibility).toHaveBeenCalledWith('chemical:thorium')
  })

  it('hides the entry of a single drawn map, which stays ticked', async () => {
    context.visibleLayers = new Set(['hydrogen_lawrence2022'])
    renderItem({ displayName: 'Hydrogen Abundance', layerId: 'hydrogen_lawrence2022' })
    expect(eye()).toBeChecked()
    await userEvent.click(eye())
    expect(context.toggleEntryVisibility).toHaveBeenCalledWith('chemical:hydrogen')
    expect(context.setLayerTicked).not.toHaveBeenCalled()
  })

  it('draws a single map, ticking it if needed', async () => {
    renderItem({ displayName: 'Hydrogen Abundance', layerId: 'hydrogen_lawrence2022' })
    expect(eye()).not.toBeChecked()
    await userEvent.click(eye())
    expect(context.setLayerTicked).toHaveBeenCalledWith('hydrogen_lawrence2022', true)
  })
})

// ─── Panel ──────────────────────────────────────────────────────────────────

describe('panel', () => {
  it('builds its content only while open', async () => {
    renderItem({ displayName: 'Iron', accordionContent: <div>Panel content</div> })
    expect(screen.queryByText('Panel content')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Show/ }))
    expect(screen.getByText('Panel content')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Hide/ }))
    fireEvent.transitionEnd(screen.getByText('Panel content').parentElement!.parentElement!, { propertyName: 'max-height' })
    expect(screen.queryByText('Panel content')).not.toBeInTheDocument()
  })

  it('keeps its content until the height of the panel has closed', async () => {
    renderItem({ displayName: 'Iron', accordionContent: <div>Panel content</div> })
    await userEvent.click(screen.getByRole('button', { name: /Show/ }))
    const content = screen.getByText('Panel content')
    const panel = content.parentElement!.parentElement!

    // Opening ends its own transition: the content stays.
    fireEvent.transitionEnd(panel, { propertyName: 'max-height' })
    await userEvent.click(screen.getByRole('button', { name: /Hide/ }))
    expect(content).toBeInTheDocument()
    // The max-height of the class takes over from the height on screen.
    expect(panel.style.maxHeight).toBe('')
    expect(panel.style.transitionProperty).toBe('')

    fireEvent.transitionEnd(content, { propertyName: 'max-height' })
    fireEvent.transitionEnd(panel, { propertyName: 'opacity' })
    expect(content).toBeInTheDocument()

    fireEvent.transitionEnd(panel, { propertyName: 'max-height' })
    expect(content).not.toBeInTheDocument()
  })

  it('drops its content when the closing transition is cancelled with no height left', async () => {
    renderItem({ displayName: 'Iron', accordionContent: <div>Panel content</div> })
    await userEvent.click(screen.getByRole('button', { name: /Show/ }))
    const content = screen.getByText('Panel content')
    const panel = content.parentElement!.parentElement!
    await userEvent.click(screen.getByRole('button', { name: /Hide/ }))

    const height = vi.spyOn(panel, 'offsetHeight', 'get').mockReturnValue(120)
    fireEvent.transitionCancel(panel, { propertyName: 'max-height' })
    expect(content).toBeInTheDocument()

    height.mockReturnValue(0)
    fireEvent.transitionCancel(panel, { propertyName: 'opacity' })
    expect(content).toBeInTheDocument()
    fireEvent.transitionCancel(panel, { propertyName: 'max-height' })
    expect(content).not.toBeInTheDocument()
  })
})

// ─── Keys inside the rows ───────────────────────────────────────────────────

describe('handleNestedKeys', () => {
  function lines() {
    document.body.innerHTML = `
      <div>
        <div data-map="a" tabindex="-1"><input type="range"><button>a</button></div>
        <span></span>
        <div data-map="b" tabindex="-1"><button data-map-handle>handle of b</button><button>b</button></div>
      </div>
      <button id="outside"></button>`
    return {
      a: document.querySelector<HTMLElement>('[data-map="a"]')!,
      b: document.querySelector<HTMLElement>('[data-map="b"]')!,
      slider: document.querySelector<HTMLElement>('input')!,
      handleOfB: document.querySelector<HTMLElement>('[data-map-handle]')!,
      buttonOfB: document.querySelector<HTMLElement>('[data-map="b"] button:not([data-map-handle])')!,
      outside: document.getElementById('outside')!,
    }
  }

  const press = (key: string, target: HTMLElement) => {
    const event = { key, target, stopPropagation: vi.fn(), preventDefault: vi.fn() }
    handleNestedKeys(event as unknown as React.KeyboardEvent, context.moveMap)
    return event
  }

  it('leaves the arrow keys of a slider to the browser', () => {
    const { slider } = lines()
    const event = press('ArrowRight', slider)
    expect(event.stopPropagation).toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('goes to the map above or below on Up and Down', () => {
    const { a, b, buttonOfB } = lines()
    const event = press('ArrowUp', buttonOfB)
    expect(document.activeElement).toBe(a)
    expect(event.stopPropagation).toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalled()
    press('ArrowDown', a)
    expect(document.activeElement).toBe(b)
  })

  it('moves the map on Up and Down on its handle, and keeps the focus on the handle', () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => frames.push(callback))
    const { a, handleOfB } = lines()
    a.focus()
    const event = press('ArrowUp', handleOfB)
    expect(context.moveMap).toHaveBeenCalledWith('b', -1)
    expect(event.stopPropagation).toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalled()
    frames.forEach(frame => frame(0))
    expect(document.activeElement).toBe(handleOfB)
    press('ArrowDown', handleOfB)
    expect(context.moveMap).toHaveBeenLastCalledWith('b', 1)
    vi.restoreAllMocks()
  })

  it('is read by the list before its rows', async () => {
    render(
      <GridListLayer<Item> items={[{ id: 'row' }]} aria-label="Layer Selection">
        {item => (
          <GridListItem id={item.id} textValue="Row">
            <div data-map="m"><Button slot="drag" aria-label="Move" data-map-handle>Move</Button></div>
          </GridListItem>
        )}
      </GridListLayer>
    )
    act(() => screen.getByRole('button', { name: 'Move' }).focus())
    await userEvent.keyboard('{ArrowDown}')
    expect(context.moveMap).toHaveBeenCalledWith('m', 1)
  })

  it('stays on the first or last map of a list outside a row', () => {
    const { a, b } = lines()
    b.focus()
    press('ArrowDown', b)
    expect(document.activeElement).toBe(b)
    a.focus()
    press('ArrowUp', a)
    expect(document.activeElement).toBe(a)
  })

  describe('past the first or last map', () => {
    function rows() {
      document.body.innerHTML = `
        <div role="grid">
          <div role="row" id="first" tabindex="-1">
            <div role="grid"><div data-map="a" role="row" tabindex="-1"></div></div>
          </div>
          <div></div>
          <div role="row" id="last" tabindex="-1">
            <div role="grid"><div data-map="b" role="row" tabindex="-1"></div></div>
          </div>
        </div>`
      return {
        a: document.querySelector<HTMLElement>('[data-map="a"]')!,
        b: document.querySelector<HTMLElement>('[data-map="b"]')!,
        first: document.getElementById('first')!,
        last: document.getElementById('last')!,
      }
    }

    it('goes to the row of the entry on Up', () => {
      const { b, last } = rows()
      const event = press('ArrowUp', b)
      expect(document.activeElement).toBe(last)
      expect(event.preventDefault).toHaveBeenCalled()
    })

    it('goes to the next row on Down', () => {
      const { a, last } = rows()
      press('ArrowDown', a)
      expect(document.activeElement).toBe(last)
    })

    it('stays on the last map of the last row', () => {
      const { b } = rows()
      b.focus()
      press('ArrowDown', b)
      expect(document.activeElement).toBe(b)
    })
  })

  it.each([
    ['another key on a map', 'Enter', 'buttonOfB'],
    ['Left on a map', 'ArrowLeft', 'buttonOfB'],
    ['Down outside the maps', 'ArrowDown', 'outside'],
  ] as const)('lets the rows handle %s', (_name, key, target) => {
    const event = press(key, lines()[target])
    expect(event.stopPropagation).not.toHaveBeenCalled()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })
})
