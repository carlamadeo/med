import {
    doctorNames, normalizeDoctorName, portalNames, specialtyNames, studyYears, usedStudyTypeCounts,
} from '@domain/library';
import {compareOptionLabels, normalize} from '@domain/utils';
import {
    categoryTypes, libraryDoctor, libraryPortal, librarySpecialty, libraryYear, studies, visibleStudies,
} from '../state/store';
import {FilterSelect} from './FilterSelect';
import {MultiSelectCombobox} from './MultiSelectCombobox';

interface LibraryTabsProps {
    availableTypes?: string[];
}

export function LibraryTabs(_props: LibraryTabsProps) {
    const {options, counts} = usedStudyTypeCounts(studies.value, categoryTypes.value);
    const records = visibleStudies.value;
    const selectedSpecialty = librarySpecialty.value;
    const selectedYear = libraryYear.value;
    const selectedDoctor = libraryDoctor.value;
    const selectedPortal = libraryPortal.value;
    const specialties = specialtyNames(records, selectedSpecialty ? [selectedSpecialty] : []);
    const years = studyYears(records, selectedYear ? [selectedYear] : []);
    const doctors = doctorNames(records, selectedDoctor ? [selectedDoctor] : []).sort(compareOptionLabels);
    const institutions = portalNames(records, selectedPortal ? [{name: selectedPortal}] : []);
    if (!records.length && !options.length && !specialties.length && !years.length && !doctors.length && !institutions.length) {
        return null;
    }

    const activeSpecialty = selectedSpecialty
        ? (specialties.find(name => normalize(name) === normalize(selectedSpecialty)) ?? selectedSpecialty)
        : '';
    const activeDoctor = selectedDoctor
        ? (doctors.find(name => normalizeDoctorName(name) === normalizeDoctorName(selectedDoctor)) ?? selectedDoctor)
        : '';
    const activePortal = selectedPortal
        ? (institutions.find(name => normalize(name) === normalize(selectedPortal)) ?? selectedPortal)
        : '';

    return (
        <search className="library-classification-filters" aria-label="Filtrar estudios">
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
            <FilterSelect label="Especialidad" aria-label="Filtrar por especialidad" value={activeSpecialty}
                          active={Boolean(activeSpecialty)} disabled={!specialties.length}
                          onChange={event => librarySpecialty.value = event.currentTarget.value}>
                <option value="">Todas</option>
                {specialties.map(name => <option key={name} value={name}>{name}</option>)}
            </FilterSelect>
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
            <FilterSelect label="Institución" aria-label="Filtrar por institución" value={activePortal}
                          active={Boolean(activePortal)} disabled={!institutions.length}
                          onChange={event => libraryPortal.value = event.currentTarget.value}>
                <option value="">Todas</option>
                {institutions.map(name => <option key={name} value={name}>{name}</option>)}
            </FilterSelect>
        </search>
    );
}
