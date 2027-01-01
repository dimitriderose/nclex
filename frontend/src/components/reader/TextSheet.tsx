import type {
  LineHeightPreset,
  MarginPreset,
  ReaderTheme,
  useReaderPreferences,
} from '../../hooks/useReaderPreferences'
import { ReaderSheet } from './ReaderSheet'

interface TextSheetProps {
  prefs: ReturnType<typeof useReaderPreferences>
  onClose: () => void
}

const SPACING: [LineHeightPreset, string][] = [['compact', 'Tight'], ['default', 'Normal'], ['relaxed', 'Loose']]
const MARGINS: [MarginPreset, string][] = [['narrow', 'Narrow'], ['default', 'Normal'], ['wide', 'Wide']]
const THEMES: [ReaderTheme, string][] = [['', 'Light'], ['sepia', 'Sepia'], ['dark', 'Dark'], ['night', 'Night']]

function Choices<T extends string | boolean>({ label, options, value, onPick }: {
  label: string
  options: [T, string][]
  value: T
  onPick: (value: T) => void
}) {
  return (
    <div className={`sheet-row${options.length > 3 ? ' stacked' : ''}`} role="group" aria-label={label}>
      <span className="sheet-label">{label}</span>
      <div className="sheet-choices">
        {options.map(([option, name]) => (
          <button key={name} type="button" aria-pressed={option === value} onClick={() => onPick(option)}>
            {option === value && <span aria-hidden="true">✓ </span>}
            {name}
          </button>
        ))}
      </div>
    </div>
  )
}

/** The phone's "Aa" sheet. Changes show on the page behind it as they are made. */
export function TextSheet({ prefs, onClose }: TextSheetProps) {
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen()
    else document.documentElement.requestFullscreen()
    onClose()
  }

  return (
    <ReaderSheet className="text-sheet" label="Text and page" onClose={onClose}>
      <div className="sheet-head">
        <h2><span aria-hidden="true">Aa&nbsp; </span>Text and page</h2>
        <button type="button" className="sheet-close" aria-label="Close text and page" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="sheet-row" role="group" aria-label="Text size">
        <span className="sheet-label">Text size</span>
        <div className="sheet-step">
          <button type="button" aria-label="Decrease font size" onClick={prefs.decreaseFontSize}>−</button>
          <b aria-live="polite">{prefs.fontSize}</b>
          <button type="button" aria-label="Increase font size" onClick={prefs.increaseFontSize}>+</button>
        </div>
      </div>
      <Choices
        label="Font"
        options={[[true, 'Serif'], [false, 'Sans']]}
        value={prefs.isSerif}
        onPick={(serif) => { if (serif !== prefs.isSerif) prefs.toggleFont() }}
      />
      <Choices label="Spacing" options={SPACING} value={prefs.lineHeightPreset} onPick={prefs.setLineHeightPreset} />
      <Choices label="Margins" options={MARGINS} value={prefs.marginPreset} onPick={prefs.setMarginPreset} />
      <Choices label="Theme" options={THEMES} value={prefs.theme} onPick={prefs.setTheme} />
      {document.fullscreenEnabled && (
        <button type="button" className="sheet-full" onClick={toggleFullscreen}>
          <span aria-hidden="true">⛶&nbsp; </span>
          {document.fullscreenElement ? 'Exit full screen' : 'Full screen'}
        </button>
      )}
    </ReaderSheet>
  )
}
