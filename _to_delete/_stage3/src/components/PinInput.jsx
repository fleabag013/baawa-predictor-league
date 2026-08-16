import { useRef } from 'react'

export default function PinInput({ value, onChange, disabled = false }) {
  const refs = useRef([])

  function handleChange(e, idx) {
    const char = e.target.value.replace(/\D/g, '').slice(-1)
    const next  = value.split('')
    next[idx]   = char
    const joined = next.join('')
    onChange(joined)

    if (char && idx < 5) {
      refs.current[idx + 1]?.focus()
    }
  }

  function handleKeyDown(e, idx) {
    if (e.key === 'Backspace') {
      if (!value[idx] && idx > 0) {
        const next = value.split('')
        next[idx - 1] = ''
        onChange(next.join(''))
        refs.current[idx - 1]?.focus()
      } else if (value[idx]) {
        const next = value.split('')
        next[idx] = ''
        onChange(next.join(''))
      }
      e.preventDefault()
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      refs.current[idx - 1]?.focus()
    } else if (e.key === 'ArrowRight' && idx < 5) {
      refs.current[idx + 1]?.focus()
    }
  }

  function handlePaste(e) {
    e.preventDefault()
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6)
    onChange(pasted)
    const nextIdx = Math.min(pasted.length, 5)
    refs.current[nextIdx]?.focus()
  }

  return (
    <div className="pin-row">
      {Array.from({ length: 6 }).map((_, idx) => (
        <input
          key={idx}
          ref={el => (refs.current[idx] = el)}
          type="tel"
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={1}
          className={`pin-box${value[idx] ? ' filled' : ''}`}
          value={value[idx] || ''}
          onChange={e => handleChange(e, idx)}
          onKeyDown={e => handleKeyDown(e, idx)}
          onPaste={handlePaste}
          disabled={disabled}
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint={idx === 5 ? 'done' : 'next'}
        />
      ))}
    </div>
  )
}
