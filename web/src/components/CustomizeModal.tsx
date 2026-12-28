import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { X } from 'lucide-react';
import { CUSTOMIZATION_OPTIONS, DEFAULT_CUSTOMIZATION, money } from '../lib/api';
import type { DrinkCustomization, Product } from '../lib/types';

interface CustomizeModalProps {
  product: Product | null;
  initial?: DrinkCustomization;
  onClose: () => void;
  onSave: (product: Product, prefs: DrinkCustomization) => void;
}

export const CustomizeModal: React.FC<CustomizeModalProps> = ({ product, initial, onClose, onSave }) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [prefs, setPrefs] = useState<DrinkCustomization>(initial || DEFAULT_CUSTOMIZATION);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (product) {
      setPrefs(initial || DEFAULT_CUSTOMIZATION);
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [product, initial]);

  const handleCancel = (e: React.SyntheticEvent) => {
    e.preventDefault();
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!product) return;
    onSave(product, prefs);
  };

  const unitPrice = product ? product.price + (prefs.size === 'Large' ? 50 : 0) : 0;

  return (
    <dialog
      ref={dialogRef}
      id="customize-modal"
      className="customize-modal"
      aria-labelledby="customize-title"
      onCancel={handleCancel}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <motion.form
        id="customize-form"
        onSubmit={handleSubmit}
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="flex flex-col max-h-[calc(100dvh-32px)]"
      >
        <div className="flex items-start justify-between gap-4 border-b border-line bg-ivory-surface px-6 py-5">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-matcha">Customize Drink</p>
            <h2 id="customize-title" className="font-display text-2xl font-semibold text-espresso">
              {product?.name || 'Drink'}
            </h2>
          </div>
          <button
            type="button"
            id="close-customize"
            onClick={onClose}
            className="inline-flex items-center gap-1.5 rounded-full border border-line bg-ivory px-3.5 py-2 text-xs font-semibold text-espresso transition hover:bg-latte-soft"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Cancel
          </button>
        </div>

        <div className="grid gap-5 overflow-y-auto px-6 py-5">
          {product?.description && <p className="text-sm leading-relaxed text-muted">{product.description}</p>}

          <fieldset className="grid gap-2.5">
            <legend className="text-xs font-bold uppercase tracking-[0.12em] text-espresso">Size</legend>
            <div className="flex flex-wrap gap-2">
              {CUSTOMIZATION_OPTIONS.size.map((opt) => {
                const active = prefs.size === opt;
                return (
                  <label
                    key={opt}
                    className={`cursor-pointer rounded-full border px-4 py-2 text-sm font-semibold transition ${
                      active
                        ? 'border-espresso bg-espresso text-ivory shadow-sm'
                        : 'border-line bg-ivory-surface text-charcoal hover:border-caramel'
                    }`}
                  >
                    <input
                      type="radio"
                      name="size"
                      value={opt}
                      checked={active}
                      onChange={() => setPrefs((p) => ({ ...p, size: opt }))}
                      className="sr-only"
                    />
                    {opt}
                    {opt === 'Large' && <span className={`ml-1.5 text-xs ${active ? 'text-latte' : 'text-matcha'}`}>+₹50</span>}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="grid gap-2.5">
            <legend className="text-xs font-bold uppercase tracking-[0.12em] text-espresso">Sweetness</legend>
            <div className="flex flex-wrap gap-2">
              {CUSTOMIZATION_OPTIONS.sweetness.map((opt) => {
                const active = prefs.sweetness === opt;
                return (
                  <label
                    key={opt}
                    className={`cursor-pointer rounded-full border px-4 py-2 text-sm font-semibold transition ${
                      active
                        ? 'border-espresso bg-espresso text-ivory shadow-sm'
                        : 'border-line bg-ivory-surface text-charcoal hover:border-caramel'
                    }`}
                  >
                    <input
                      type="radio"
                      name="sweetness"
                      value={opt}
                      checked={active}
                      onChange={() => setPrefs((p) => ({ ...p, sweetness: opt }))}
                      className="sr-only"
                    />
                    {opt}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="grid gap-2.5">
            <legend className="text-xs font-bold uppercase tracking-[0.12em] text-espresso">Milk</legend>
            <div className="flex flex-wrap gap-2">
              {CUSTOMIZATION_OPTIONS.milk.map((opt) => {
                const active = prefs.milk === opt;
                return (
                  <label
                    key={opt}
                    className={`cursor-pointer rounded-full border px-4 py-2 text-sm font-semibold transition ${
                      active
                        ? 'border-espresso bg-espresso text-ivory shadow-sm'
                        : 'border-line bg-ivory-surface text-charcoal hover:border-caramel'
                    }`}
                  >
                    <input
                      type="radio"
                      name="milk"
                      value={opt}
                      checked={active}
                      onChange={() => setPrefs((p) => ({ ...p, milk: opt }))}
                      className="sr-only"
                    />
                    {opt}
                  </label>
                );
              })}
            </div>
          </fieldset>

          <fieldset className="grid gap-2.5">
            <legend className="text-xs font-bold uppercase tracking-[0.12em] text-espresso">Ice</legend>
            <div className="flex flex-wrap gap-2">
              {CUSTOMIZATION_OPTIONS.ice.map((opt) => {
                const active = prefs.ice === opt;
                return (
                  <label
                    key={opt}
                    className={`cursor-pointer rounded-full border px-4 py-2 text-sm font-semibold transition ${
                      active
                        ? 'border-espresso bg-espresso text-ivory shadow-sm'
                        : 'border-line bg-ivory-surface text-charcoal hover:border-caramel'
                    }`}
                  >
                    <input
                      type="radio"
                      name="ice"
                      value={opt}
                      checked={active}
                      onChange={() => setPrefs((p) => ({ ...p, ice: opt }))}
                      className="sr-only"
                    />
                    {opt}
                  </label>
                );
              })}
            </div>
          </fieldset>
        </div>

        <div className="border-t border-line bg-ivory-surface px-6 py-4">
          <motion.button
            whileTap={{ scale: 0.98 }}
            type="submit"
            id="customize-save-btn"
            className="w-full rounded-full bg-caramel px-6 py-3.5 text-sm font-bold text-espresso shadow-sm transition hover:bg-caramel-hover"
          >
            Save &amp; Add · {money(unitPrice)}
          </motion.button>
        </div>
      </motion.form>
    </dialog>
  );
};
