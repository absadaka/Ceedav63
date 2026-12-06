import { useEffect, useId, useState, type KeyboardEvent } from "react";

/** Keep focus in the editable field; only an explicit choice replaces custom text. */
export function useCatalogCombobox<T extends { id: string }>({
  items, open, setOpen, onSelect,
}: {
  items: T[];
  open: boolean;
  setOpen: (open: boolean) => void;
  onSelect: (item: T) => void;
}) {
  const listId = useId();
  const [activeId, setActiveId] = useState<string | null>(null);
  const activeIndex = open ? items.findIndex(item => item.id === activeId) : -1;
  const optionId = (index: number) => `${listId}-option-${index}`;

  useEffect(() => {
    if (open && activeIndex >= 0) {
      document.getElementById(`${listId}-option-${activeIndex}`)?.scrollIntoView({ block: "nearest" });
    }
  }, [open, activeIndex, listId]);

  const close = () => { setOpen(false); setActiveId(null); };
  const reset = () => { setActiveId(null); setOpen(true); };
  const select = (item: T) => { close(); onSelect(item); };

  // Return whether the key belongs to the picker, so Enter cannot also add a part.
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return true;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = event.key === "ArrowDown"
        ? (activeIndex + 1) % items.length
        : (activeIndex <= 0 ? items.length - 1 : activeIndex - 1);
      setActiveId(items[next]?.id ?? null);
      setOpen(true);
      return true;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return true;
    }
    if (event.key === "Tab") close();
    if (event.key === "Enter" && open && items.length > 0) {
      event.preventDefault();
      if (!event.repeat && activeIndex >= 0) select(items[activeIndex]);
      return true;
    }
    return false;
  };

  return {
    listId, activeIndex, optionId, select, reset, close, onKeyDown,
    inputProps: {
      role: "combobox" as const,
      "aria-autocomplete": "list" as const,
      "aria-expanded": open,
      "aria-controls": open ? listId : undefined,
      "aria-activedescendant": open && activeIndex >= 0 ? optionId(activeIndex) : undefined,
      onBlur: close,
    },
  };
}
