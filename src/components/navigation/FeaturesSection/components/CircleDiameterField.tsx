import React, { useEffect, useRef, useState } from 'react';
import { clampCircleRadius, MAX_CIRCLE_RADIUS_M } from 'services/drawing/DrawingUtils';
import styles from './CircleDiameterField.module.scss';

interface CircleDiameterFieldProps {
  /** In meters. */
  radius: number;
  onRadiusChange: (radius: number) => void;
}

const MAX_DIAMETER_KM = (2 * MAX_CIRCLE_RADIUS_M) / 1000;

/** In km. */
const formatDiameter = (radius: number) =>
  ((2 * radius) / 1000).toLocaleString('en-US', { maximumSignificantDigits: 6, useGrouping: false });

/** A number of km, with commas between thousands or without, or NaN. */
const parseKm = (text: string): number =>
  /^(\d+|\d{1,3}(,\d{3})+)?(\.\d*)?$/.test(text.trim()) ? Number(text.replaceAll(',', '')) : NaN;

/** The diameter of a circle in edit mode, saved on Enter or when the field loses focus. Escape brings the saved one back. */
export const CircleDiameterField: React.FC<CircleDiameterFieldProps> = ({ radius, onRadiusChange }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const saved = formatDiameter(radius);
  const [text, setText] = useState(saved);
  // A drag of the rim replaces a text not saved yet.
  useEffect(() => setText(saved), [radius, saved]);

  const save = () => {
    const diameterKm = parseKm(text);
    // The saved text is rounded, so it is not read back.
    const newRadius = text !== saved && diameterKm > 0 ? clampCircleRadius((diameterKm * 1000) / 2) : radius;
    setText(formatDiameter(newRadius));
    if (newRadius !== radius) onRadiusChange(newRadius);
  };

  // The list handles keys before the input does, and takes the arrows to move the focus.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target !== inputRef.current || event.key === 'Tab') return;
      event.stopPropagation();
      if (event.key === 'Enter') save();
      if (event.key === 'Escape') setText(saved);
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  });

  return (
    <label className={styles.field}>
      Diameter
      <input
        ref={inputRef}
        className={styles.input}
        type="text"
        inputMode="decimal"
        aria-label="Diameter in km"
        title={`At most ${MAX_DIAMETER_KM.toLocaleString('en-US')} km`}
        value={text}
        onChange={event => setText(event.target.value)}
        // After the press that takes the focus: one on the rim of the circle as it shows starts a drag from there.
        onBlur={() => setTimeout(save)}
      />
      km
    </label>
  );
};
