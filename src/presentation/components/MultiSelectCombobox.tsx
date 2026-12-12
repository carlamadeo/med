import {useRef, useState, useEffect, useCallback} from 'preact/hooks';
import {matchesWordPrefix} from '@domain/utils';

export interface MultiSelectComboboxProps {
    options: string[];
    value: string[];
    onChange: (value: string[]) => void;
    placeholder?: string;
    searchPlaceholder?: string;
    searchLabel?: string;
    searchMaxLength?: number;
    label?: string;
    ariaLabel?: string;
    optionCounts?: Record<string, number>;
    required?: boolean;
    allowCreate?: boolean;
    singleSelection?: boolean;
    disabled?: boolean;
    ariaDescribedBy?: string;
}

export function MultiSelectCombobox({
                                        options,
                                        value,
                                        onChange,
                                        placeholder = 'Elegí tipos…',
                                        searchPlaceholder = 'Filtrar o escribir un tipo nuevo…',
                                        searchLabel = 'Filtrar o agregar tipo de estudio',
                                        searchMaxLength,
                                        label,
                                        ariaLabel,
                                        optionCounts,
                                        required = false,
                                        allowCreate = false,
                                        singleSelection = false,
                                        disabled = false,
                                        ariaDescribedBy,
                                    }: MultiSelectComboboxProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [search, setSearch] = useState('');
    const [activeIndex, setActiveIndex] = useState(-1);
    const buttonRef = useRef<HTMLDivElement>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const id = useRef(`combobox-${Math.random().toString(36).slice(2)}`).current;
    const labelId = `${id}-label`;
    const listId = `${id}-list`;

    const trimmedSearch = search.trim().replace(/\s+/g, ' ');
    const normalizedSearch = trimmedSearch.toLocaleLowerCase('es');
    const filteredOptions = options.filter(opt =>
        matchesWordPrefix(opt.toLocaleLowerCase('es'), normalizedSearch)
    );
    const hasExactMatch = trimmedSearch !== '' && (
        options.some(opt => opt.toLocaleLowerCase('es') === normalizedSearch) ||
        value.some(opt => opt.toLocaleLowerCase('es') === normalizedSearch)
    );
    const canCreate = allowCreate && trimmedSearch !== '' && !hasExactMatch;

    const closeDropdown = useCallback(() => {
        setIsOpen(false);
        setSearch('');
        setActiveIndex(-1);
    }, []);

    const toggleOption = useCallback((option: string) => {
        const newValue = value.includes(option)
            ? value.filter(v => v !== option)
            : singleSelection ? [option] : [...value, option];
        onChange(newValue);
        closeDropdown();
        buttonRef.current?.focus();
    }, [value, onChange, closeDropdown, singleSelection]);

    const createOption = useCallback((custom: string) => {
        if (!custom) return;
        if (!value.some(v => v.toLocaleLowerCase('es') === custom.toLocaleLowerCase('es'))) {
            onChange(singleSelection ? [custom] : [...value, custom]);
        }
        closeDropdown();
        buttonRef.current?.focus();
    }, [onChange, value, closeDropdown, singleSelection]);

    const handleKeyDown = useCallback((event: KeyboardEvent) => {
        if (disabled) return;
        switch (event.key) {
            case 'ArrowDown':
                event.preventDefault();
                if (!isOpen) setIsOpen(true);
                setActiveIndex(prev => Math.min(prev + 1, filteredOptions.length - 1));
                break;
            case 'ArrowUp':
                event.preventDefault();
                setActiveIndex(prev => Math.max(prev - 1, -1));
                break;
            case 'Enter':
            case ' ':
                if (!isOpen) {
                    event.preventDefault();
                    setIsOpen(true);
                } else if (activeIndex >= 0 && activeIndex < filteredOptions.length) {
                    event.preventDefault();
                    const option = filteredOptions[activeIndex];
                    if (option) toggleOption(option);
                }
                break;
            case 'Escape':
                if (!isOpen) break;
                event.preventDefault();
                event.stopPropagation();
                closeDropdown();
                buttonRef.current?.focus();
                break;
            case 'Tab':
                closeDropdown();
                break;
            case 'Backspace':
                if (!search && value.length > 0) {
                    onChange(value.slice(0, -1));
                    inputRef.current?.focus();
                }
                break;
        }
    }, [activeIndex, closeDropdown, disabled, filteredOptions, isOpen, onChange, search, toggleOption, value]);

    const removeTag = useCallback((option: string) => {
        onChange(value.filter(v => v !== option));
        buttonRef.current?.focus();
    }, [value, onChange]);

    const handleSearchKeyDown = useCallback((event: KeyboardEvent) => {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            setActiveIndex(prev => Math.min(prev + 1, filteredOptions.length - 1));
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActiveIndex(prev => Math.max(prev - 1, -1));
        } else if (event.key === 'Enter') {
            event.preventDefault();
            if (activeIndex >= 0 && activeIndex < filteredOptions.length) {
                const option = filteredOptions[activeIndex];
                if (option) {
                    toggleOption(option);
                }
            } else if (canCreate) {
                createOption(trimmedSearch);
            }
        } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeDropdown();
            buttonRef.current?.focus();
        } else if (event.key === 'Tab') {
            closeDropdown();
        }
    }, [activeIndex, canCreate, closeDropdown, createOption, filteredOptions, toggleOption, trimmedSearch]);

    const handleInputChange = useCallback((event: Event) => {
        const target = event.currentTarget as HTMLInputElement;
        setSearch(target.value);
        setActiveIndex(-1);
    }, []);

    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (!buttonRef.current?.contains(event.target as Node) &&
                !listRef.current?.contains(event.target as Node)) {
                closeDropdown();
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [closeDropdown]);

    useEffect(() => {
        if (isOpen) {
            setActiveIndex(-1);
            inputRef.current?.focus();
        }
    }, [isOpen]);

    useEffect(() => {
        if (disabled) closeDropdown();
    }, [disabled, closeDropdown]);

    return (
        <div className="multi-select-combobox">
            {label && (
                <label id={labelId} onClick={() => buttonRef.current?.focus()}>
                    {label}
                </label>
            )}
            <div className="combobox-trigger"
                 role="combobox"
                 aria-expanded={isOpen}
                 aria-controls={listId}
                 aria-autocomplete="list"
                 aria-required={required}
                 aria-disabled={disabled || undefined}
                 aria-describedby={ariaDescribedBy}
                 aria-labelledby={label && !ariaLabel ? labelId : undefined}
                 aria-label={ariaLabel ?? (label ? undefined : 'Tipos de estudio')}
                 onClick={() => { if (!disabled) setIsOpen(!isOpen); }}
                 onKeyDown={handleKeyDown}
                 tabIndex={disabled ? -1 : 0}
                 ref={buttonRef}
                 id={id}>
                <div className="combobox-tags">
                    {value.map((opt) => (
                        <span key={opt} className="combobox-tag">
                            {opt}
                            <button type="button"
                                    className="combobox-tag-remove"
                                    disabled={disabled}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        removeTag(opt);
                                    }}
                                    onKeyDown={(e) => e.stopPropagation()}
                                    aria-label={`Quitar ${opt}`}>
                                <svg className="icon" aria-hidden="true"><use href="#i-close"/></svg>
                            </button>
                        </span>
                    ))}
                    {value.length === 0 && <span className="combobox-placeholder">{placeholder}</span>}
                </div>
                <svg className="icon combobox-chevron" aria-hidden="true">
                    <use href="#i-chevron-down"/>
                </svg>
            </div>
            {isOpen && !disabled && (
                <ul className="combobox-dropdown" role="listbox" id={listId} ref={listRef}
                    aria-multiselectable={!singleSelection || undefined}>
                    <li className="combobox-search-wrapper">
                        <input type="text"
                               className="combobox-search"
                               placeholder={searchPlaceholder}
                               maxLength={searchMaxLength}
                               value={search}
                               onInput={handleInputChange}
                               onKeyDown={handleSearchKeyDown}
                               onClick={(e) => e.stopPropagation()}
                               ref={inputRef}
                               autoComplete="off"
                               aria-label={searchLabel}/>
                    </li>
                    {filteredOptions.length === 0 && !canCreate ? (
                        <li className="combobox-empty" role="option" aria-disabled="true">
                            Sin coincidencias
                        </li>
                    ) : (
                        <>
                            {filteredOptions.map((opt, index) => (
                                <li key={opt}
                                    role="option"
                                    aria-selected={value.includes(opt)}
                                    aria-checked={singleSelection ? undefined : value.includes(opt)}
                                    className={`combobox-option ${value.includes(opt) ? 'selected' : ''} ${index === activeIndex ? 'active' : ''}`}
                                    onClick={() => toggleOption(opt)}
                                    onMouseEnter={() => setActiveIndex(index)}>
                                    <span>{opt}</span>
                                    {optionCounts && optionCounts[opt] !== undefined && (
                                        <span className="combobox-option-count">{optionCounts[opt]}</span>
                                    )}
                                </li>
                            ))}
                            {canCreate && (
                                <li role="option"
                                    aria-selected={false}
                                    className="combobox-option combobox-create"
                                    onClick={() => createOption(trimmedSearch)}>
                                    <span>+ Agregar «{trimmedSearch}»</span>
                                </li>
                            )}
                        </>
                    )}
                </ul>
            )}
        </div>
    );
}
