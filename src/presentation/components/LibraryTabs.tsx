import {
    doctorNames, normalizeDoctorName, specialtyNames, studyYears, usedStudyTypeCounts,
} from '@domain/library';
import {compareOptionLabels, normalize} from '@domain/utils';
import {
    categoryTypes, libraryDoctor, librarySpecialty, libraryYear, studies, visibleStudies,
} from '../state/store';
import {FilterSelect} from './FilterSelect';
import {MultiSelectCombobox} from './MultiSelectCombobox';

interface LibraryTabsProps {
    availableTypes?: string[];
}

export function LibraryTabs(_props: LibraryTabsProps) {
    const {options, counts} = usedStudyTypeCounts(studies.value, categoryTypes.value);
    const records = visibleStudies.value;
    const selectedYear = libraryYear.value;
    const selectedDoctor = libraryDoctor.value;
    const selectedSpecialty = librarySpecialty.value;
    const years = studyYears(records, selectedYear ? [selectedYear] : []);
    const doctors = doctorNames(records, selectedDoctor ? [selectedDoctor] : []).sort(compareOptionLabels);
    const specialties = specialtyNames(records, selectedSpecialty ? [selectedSpecialty] : []);
    if (!records.length && !options.length && !years.length && !doctors.length && !specialties.length) {
        return null;
    }

    const activeDoctor = selectedDoctor
        ? (doctors.find(name => normalizeDoctorName(name) === normalizeDoctorName(selectedDoctor)) ?? selectedDoctor)
        : '';
    const activeSpecialty = selectedSpecialty
        ? (specialties.find(name => normalize(name) === normalize(selectedSpecialty)) ?? selectedSpecialty)
        : '';

    return (
        <search id="library-filter-fields" className="library-classification-filters" aria-label="Filtrar estudios">
            {options.length > 0 && <div id="categories" className="library-type-filter">
                <MultiSelectCombobox
                    options={options}
                    optionCounts={counts}
                    value={categoryTypes.value}
                    onChange={(next) => {
                        categoryTypes.value = next;
                    }}
                    placeholder="Todos los tipos"
                    searchPlaceholder="Buscar tipo…"
                    label="Tipo de estudio"
                    ariaLabel="Filtrar por tipo de estudio"
                />
            </div>}
            <FilterSelect label="Año" aria-label="Filtrar por año" value={selectedYear}
                          active={Boolean(selectedYear)} disabled={!years.length}
                          onChange={event => libraryYear.value = event.currentTarget.value}>
                <option value="">Todos</option>
                {years.map(year => <option key={year} value={year}>{year}</option>)}
            </FilterSelect>
            <FilterSelect label="Profesional" aria-label="Filtrar por profesional" value={activeDoctor}
                          active={Boolean(activeDoctor)} disabled={!doctors.length}
                          onChange={event => libraryDoctor.value = event.currentTarget.value}>
                <option value="">Todos</option>
                {doctors.map(name => <option key={name} value={name}>{name}</option>)}
            </FilterSelect>
            <FilterSelect label="Especialidad" aria-label="Filtrar por especialidad" value={activeSpecialty}
                          active={Boolean(activeSpecialty)} disabled={!specialties.length}
                          onChange={event => librarySpecialty.value = event.currentTarget.value}>
                <option value="">Todas</option>
                {specialties.map(name => <option key={name} value={name}>{name}</option>)}
            </FilterSelect>
        </search>
    );
}
