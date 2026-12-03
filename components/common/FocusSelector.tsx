import React from 'react';
import { FOCUS_MODES, FocusModeId } from '../../constants/navigation';

interface FocusSelectorProps {
  currentFocus: FocusModeId | null;
  onSelectFocus: (focusId: FocusModeId) => void;
  onClose?: () => void;
  isModal?: boolean;
}

export const FocusSelector: React.FC<FocusSelectorProps> = ({
  currentFocus,
  onSelectFocus,
  onClose,
  isModal = false,
}) => {
  const primaryFocuses = FOCUS_MODES.filter((f) => f.id !== 'all');
  const allMode = FOCUS_MODES.find((f) => f.id === 'all')!;

  const content = (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xl max-w-3xl w-full p-6 sm:p-8 max-h-[90dvh] overflow-y-auto">
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200 mb-2">
            Workspace Focus
          </span>
          <h2 className="text-2xl font-bold text-slate-900">What are you focusing on today?</h2>
          <p className="text-sm text-slate-600 mt-1">
            Pick an area to keep your navigation clean and focused. You still have full access to everything and can switch or view All Tools anytime.
          </p>
        </div>
        {isModal && onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            aria-label="Close focus picker"
          >
            ✕
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
        {primaryFocuses.map((mode) => {
          const isSelected = currentFocus === mode.id;
          return (
            <button
              key={mode.id}
              type="button"
              onClick={() => onSelectFocus(mode.id)}
              className={`text-left p-4 rounded-xl border transition-all flex items-start gap-3.5 ${
                isSelected
                  ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/20'
                  : 'border-slate-200 bg-white hover:border-blue-300 hover:bg-slate-50'
              }`}
            >
              <span className="text-2xl leading-none mt-0.5 shrink-0">{mode.icon}</span>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-slate-900 text-sm">{mode.label}</span>
                  {isSelected && (
                    <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-blue-600 text-white">
                      Active
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">{mode.description}</p>
              </div>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => onSelectFocus(allMode.id)}
        className={`w-full text-left p-3.5 rounded-xl border transition-all flex items-center justify-between gap-3 ${
          currentFocus === 'all'
            ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/20'
            : 'border-slate-200 bg-slate-50 hover:border-slate-300 hover:bg-slate-100'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="text-xl leading-none shrink-0">{allMode.icon}</span>
          <div className="min-w-0">
            <span className="font-semibold text-slate-900 text-sm block">{allMode.label}</span>
            <span className="text-xs text-slate-600 block">{allMode.description}</span>
          </div>
        </div>
        <span className="text-xs font-semibold text-blue-600 shrink-0">Show Everything →</span>
      </button>
    </div>
  );

  if (isModal) {
    return (
      <div
        className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
        onClick={onClose}
      >
        <div onClick={(e) => e.stopPropagation()} className="w-full max-w-3xl">
          {content}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center p-4 sm:p-6">
      {content}
    </div>
  );
};
