import type {JSX} from 'preact';

type Props = JSX.IntrinsicElements['select'] & {
    label: string;
    active?: boolean;
};

export function FilterSelect({label, active, ...selectProps}: Props) {
    return (
        <label className="filter-field">
            <span className="filter-field-label">{label}</span>
            <span className="select-control">
                <select data-active={active || undefined} {...selectProps}/>
                <svg className="icon" aria-hidden="true"><use href="#i-chevron-down"/></svg>
            </span>
        </label>
    );
}
