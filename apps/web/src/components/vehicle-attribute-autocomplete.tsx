import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import {
  filterAndMergeSuggestions,
  type AutocompleteSuggestion,
} from "../data/indian-vehicles";
import { api, queryString } from "../lib/api";

export type { AutocompleteSuggestion };

const DEBOUNCE_MS = 200;

interface VehicleAttributeAutocompleteProps {
  readonly "aria-describedby"?: string;
  readonly className?: string;
  readonly defaultValue?: string;
  readonly disabled?: boolean;
  readonly endpoint?: string;
  readonly filterRemoteSuggestion?: (item: AutocompleteSuggestion) => boolean;
  readonly localSuggestions?: readonly AutocompleteSuggestion[];
  readonly maxLength?: number;
  readonly maxSuggestions?: number;
  readonly name: string;
  readonly onBlur?: () => void;
  readonly onChange?: (value: string) => void;
  readonly openOnFocus?: boolean;
  readonly placeholder?: string;
  readonly required?: boolean;
  readonly value?: string;
}

export default function VehicleAttributeAutocomplete({
  "aria-describedby": ariaDescribedby,
  className = "",
  defaultValue,
  disabled = false,
  endpoint,
  filterRemoteSuggestion,
  localSuggestions,
  maxLength,
  maxSuggestions,
  name,
  onBlur,
  onChange,
  openOnFocus,
  placeholder,
  required = false,
  value: controlledValue,
}: VehicleAttributeAutocompleteProps) {
  const hasLocal = localSuggestions !== undefined;
  const effectiveOpenOnFocus = openOnFocus ?? hasLocal;
  const effectiveMaxSuggestions = maxSuggestions ?? (hasLocal ? 25 : 10);
  const isControlled = controlledValue !== undefined;
  const [internalValue, setInternalValue] = useState(defaultValue ?? "");
  const value = isControlled ? controlledValue : internalValue;
  const [remoteSuggestions, setRemoteSuggestions] = useState<
    readonly AutocompleteSuggestion[]
  >([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listboxRef = useRef<HTMLUListElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const requestSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressAutoOpenRef = useRef(true);
  const skipNextFocusOpenRef = useRef(false);
  const groupId = useId();
  const listboxId = `${groupId}-listbox`;
  const inputId = `${groupId}-input`;

  const filteredRemote = useMemo(() => {
    if (filterRemoteSuggestion === undefined) return remoteSuggestions;
    return remoteSuggestions.filter(filterRemoteSuggestion);
  }, [remoteSuggestions, filterRemoteSuggestion]);

  const suggestions = useMemo<readonly AutocompleteSuggestion[]>(() => {
    if (!hasLocal) return filteredRemote;
    return filterAndMergeSuggestions(
      value,
      localSuggestions,
      filteredRemote,
      effectiveMaxSuggestions,
    );
  }, [
    hasLocal,
    localSuggestions,
    value,
    filteredRemote,
    effectiveMaxSuggestions,
  ]);

  const fetchSuggestions = useCallback(
    async (query: string, seq: number) => {
      if (endpoint === undefined) return;
      if (abortRef.current !== null) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      setLoading(true);
      try {
        const result = await api<readonly AutocompleteSuggestion[]>(
          `${endpoint}${queryString({ q: query, limit: String(Math.min(effectiveMaxSuggestions, 20)) })}`,
          { signal: controller.signal },
        );
        if (seq !== requestSeq.current) return;
        setRemoteSuggestions(result);
        if (!hasLocal) {
          setOpen(!suppressAutoOpenRef.current && result.length > 0);
          setActiveIndex(-1);
        }
      } catch (error: unknown) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        if (seq !== requestSeq.current) return;
        setRemoteSuggestions([]);
        if (!hasLocal) {
          setOpen(false);
        }
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [endpoint, effectiveMaxSuggestions, hasLocal],
  );

  useEffect(() => {
    if (debounceRef.current !== null) clearTimeout(debounceRef.current);
    const trimmed = value.trim();
    if (trimmed === "") {
      setRemoteSuggestions([]);
      setLoading(false);
      if (!hasLocal) {
        setOpen(false);
      }
      return;
    }
    if (endpoint === undefined) return;
    const seq = ++requestSeq.current;
    debounceRef.current = setTimeout(() => {
      void fetchSuggestions(trimmed, seq);
    }, DEBOUNCE_MS);
    return () => {
      if (debounceRef.current !== null) clearTimeout(debounceRef.current);
    };
  }, [value, endpoint, fetchSuggestions, hasLocal]);

  useEffect(() => {
    return () => {
      if (debounceRef.current !== null) clearTimeout(debounceRef.current);
      if (abortRef.current !== null) abortRef.current.abort();
    };
  }, []);

  useEffect(() => {
    if (activeIndex < 0 || !open) return;
    const activeEl = listboxRef.current?.children[activeIndex] as
      | HTMLElement
      | undefined;
    if (typeof activeEl?.scrollIntoView === "function") {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (
        containerRef.current !== null &&
        !containerRef.current.contains(event.target as Node)
      ) {
        suppressAutoOpenRef.current = true;
        setOpen(false);
        setActiveIndex(-1);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  function handleInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const newValue = event.target.value;
    suppressAutoOpenRef.current = false;
    if (!isControlled) setInternalValue(newValue);
    onChange?.(newValue);
    if (hasLocal) {
      const nextMatches = filterAndMergeSuggestions(
        newValue,
        localSuggestions,
        filteredRemote,
        effectiveMaxSuggestions,
      );
      setOpen(nextMatches.length > 0);
      setActiveIndex(-1);
    }
  }

  function handleFocus() {
    if (skipNextFocusOpenRef.current) {
      skipNextFocusOpenRef.current = false;
      return;
    }
    if (!effectiveOpenOnFocus || disabled) return;
    suppressAutoOpenRef.current = false;
    if (suggestions.length > 0) {
      setOpen(true);
      setActiveIndex(-1);
    }
  }

  function selectSuggestion(suggestion: AutocompleteSuggestion) {
    suppressAutoOpenRef.current = true;
    if (!isControlled) setInternalValue(suggestion.name);
    onChange?.(suggestion.name);
    if (!hasLocal) setRemoteSuggestions([]);
    setOpen(false);
    setActiveIndex(-1);
    if (document.activeElement !== inputRef.current) {
      skipNextFocusOpenRef.current = true;
      inputRef.current?.focus();
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || suggestions.length === 0) {
      if (event.key === "ArrowDown" && suggestions.length > 0) {
        event.preventDefault();
        suppressAutoOpenRef.current = false;
        setOpen(true);
        setActiveIndex(0);
      }
      return;
    }

    switch (event.key) {
      case "ArrowDown": {
        event.preventDefault();
        setActiveIndex((prev) =>
          prev < suggestions.length - 1 ? prev + 1 : 0,
        );
        break;
      }
      case "ArrowUp": {
        event.preventDefault();
        setActiveIndex((prev) =>
          prev > 0 ? prev - 1 : suggestions.length - 1,
        );
        break;
      }
      case "Enter": {
        if (activeIndex >= 0 && activeIndex < suggestions.length) {
          event.preventDefault();
          selectSuggestion(suggestions[activeIndex]!);
        }
        break;
      }
      case "Escape": {
        event.preventDefault();
        suppressAutoOpenRef.current = true;
        setOpen(false);
        setActiveIndex(-1);
        break;
      }
    }
  }

  function handleBlur() {
    onBlur?.();
  }

  function handleSuggestionMouseDown(
    event: React.MouseEvent,
    suggestion: AutocompleteSuggestion,
  ) {
    event.preventDefault();
    selectSuggestion(suggestion);
  }

  const isVisible = open && suggestions.length > 0;
  const activeDescendantId =
    activeIndex >= 0 && isVisible
      ? `${groupId}-option-${activeIndex}`
      : undefined;

  return (
    <div
      className={`autocomplete-wrapper${className !== "" ? ` ${className}` : ""}`}
      ref={containerRef}
    >
      <input
        aria-activedescendant={activeDescendantId}
        aria-autocomplete="list"
        aria-controls={isVisible ? listboxId : undefined}
        aria-describedby={ariaDescribedby}
        aria-expanded={isVisible}
        aria-haspopup="listbox"
        aria-owns={isVisible ? listboxId : undefined}
        autoComplete="off"
        disabled={disabled}
        id={inputId}
        maxLength={maxLength}
        name={name}
        onBlur={handleBlur}
        onChange={handleInputChange}
        onFocus={handleFocus}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        ref={inputRef}
        required={required}
        role="combobox"
        type="text"
        value={value}
      />
      {loading ? (
        <span aria-hidden className="autocomplete-spinner" />
      ) : null}
      {isVisible ? (
        <ul
          className="autocomplete-listbox"
          id={listboxId}
          ref={listboxRef}
          role="listbox"
        >
          {suggestions.map((suggestion, index) => {
            const isActive = index === activeIndex;
            return (
              <li
                aria-selected={isActive}
                className={`autocomplete-option${isActive ? " autocomplete-option--active" : ""}`}
                id={`${groupId}-option-${index}`}
                key={suggestion.name}
                onMouseDown={(event) =>
                  handleSuggestionMouseDown(event, suggestion)
                }
                role="option"
              >
                {suggestion.swatch !== undefined ? (
                  <span
                    aria-hidden="true"
                    className="autocomplete-swatch"
                    style={{ background: suggestion.swatch }}
                  />
                ) : null}
                <span>{suggestion.name}</span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
