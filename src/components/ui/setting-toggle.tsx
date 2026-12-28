import { sfx } from '../../audio/sfx-proxy';
import { useGameStore } from '../../store';

interface SettingToggleProps {
  value: boolean;
  onChange: (value: boolean) => void;
  className?: string;
  ariaLabel?: string;
}

export function SettingToggle({ value, onChange, className = '', ariaLabel }: SettingToggleProps) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      className={`setting-dropdown ${className}`.trim()}
      data-active={value}
      onClick={(event) => {
        event.stopPropagation();
        if (useGameStore.getState().settings.sfxEnabled) {
          sfx.playUIClick();
        }
        onChange(!value);
      }}
    >
      {value ? 'On' : 'Off'}
    </button>
  );
}
