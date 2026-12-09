import {
    doctorNames, normalizeDoctorName, portalNames, specialtyNames, studyYears, usedStudyTypeCounts,
} from '@domain/library';
import {compareOptionLabels, normalize} from '@domain/utils';
import {
    categoryTypes, libraryDoctor, libraryPortal, librarySpecialty, libraryYear, studies, visibleStudies,
} from '../state/store';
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
                    ariaLabel="Filtrar por tipo de estudio"
                />
            </div>}
            <div className="library-select-filter">
                <select aria-label="Filtrar por especialidad" value={activeSpecialty}
                        disabled={!specialties.length}
                        onChange={event => librarySpecialty.value = event.currentTarget.value}>
                    <option value="">Todas las especialidades</option>
                    {specialties.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
                <svg className="icon" aria-hidden="true">
                    <use href="#i-chevron-down"/>
                </svg>
            </div>
            <div className="library-select-filter">
                <select aria-label="Filtrar por año" value={selectedYear}
                        disabled={!years.length}
                        onChange={event => libraryYear.value = event.currentTarget.value}>
                    <option value="">Todos los años</option>
                    {years.map(year => <option key={year} value={year}>{year}</option>)}
                </select>
                <svg className="icon" aria-hidden="true">
                    <use href="#i-chevron-down"/>
                </svg>
            </div>
            <div className="library-select-filter">
                <select aria-label="Filtrar por profesional" value={activeDoctor}
                        disabled={!doctors.length}
                        onChange={event => libraryDoctor.value = event.currentTarget.value}>
                    <option value="">Todos los profesionales</option>
                    {doctors.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
                <svg className="icon" aria-hidden="true">
                    <use href="#i-chevron-down"/>
                </svg>
            </div>
            <div className="library-select-filter">
                <select aria-label="Filtrar por institución" value={activePortal}
                        disabled={!institutions.length}
                        onChange={event => libraryPortal.value = event.currentTarget.value}>
                    <option value="">Todas las instituciones</option>
                    {institutions.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
                <svg className="icon" aria-hidden="true">
                    <use href="#i-chevron-down"/>
                </svg>
            </div>
        </search>
    );
}
