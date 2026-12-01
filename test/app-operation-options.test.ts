import {act} from 'preact/test-utils';
import {expect, it, vi} from 'vitest';
import {directoriesReady, doctors, operations, portals, setEditorOpen, setStudies} from '@presentation/state/store';
import {$, mountPage, typeInto} from './page';

it('selects saved surgeons and institutions in both operation forms', async () => {
    await mountPage();
    await vi.waitFor(() => expect(directoriesReady.value).toBe(true));
    await act(() => {
        setStudies([]);
        doctors.value = ['Zárate', 'Otros', 'Álvarez'].map(name => ({id: name, name, addresses: []}));
        portals.value = ['Zonal', 'Otra', 'Álamo'].map(name => ({name, displayName: name, url: 'https://example.com'}));
        operations.value = [];
        $('#nav-operaciones').click();
    });
    await act(() => $('.operations-head-actions button').click());

    async function chooseSuggestion(field: string, expected: string[]) {
        await act(() => $(`input[name="${field}"]`).click());
        const options = [...document.querySelectorAll<HTMLButtonElement>('dialog[open] [role="option"] button')];
        expect(options.map(option => option.querySelector('span')?.textContent)).toEqual(expected);
        await act(() => options[0]!.click());
    }

    await chooseSuggestion('surgeon', ['Álvarez', 'Zárate', 'Otros']);
    await chooseSuggestion('institution', ['Álamo', 'Zonal', 'Otra']);
    await act(async () => {
        typeInto('#operation-name', 'Operación de prueba');
        typeInto('#operation-date', '2024-01-01');
        typeInto('#operation-type', 'Procedimiento');
        $<HTMLFormElement>('#operation-form').requestSubmit();
    });
    await vi.waitFor(() => expect(operations.value[0]).toMatchObject({surgeon: 'Álvarez', institution: 'Álamo'}));

    await act(() => setEditorOpen(true));
    await act(() => $('#create-operation').click());
    await chooseSuggestion('newOperationSurgeon', ['Álvarez', 'Zárate', 'Otros']);
    await chooseSuggestion('newOperationInstitution', ['Álamo', 'Zonal', 'Otra']);
    await act(async () => {
        typeInto('#new-operation-name', 'Operación desde estudio');
        typeInto('[name="newOperationDate"]', '2024-01-02');
        typeInto('[name="newOperationType"]', 'Procedimiento');
        typeInto('[name="newOperationInstitution"]', 'Institución nueva');
        $('#save-new-operation').click();
    });
    await vi.waitFor(() => expect(operations.value).toContainEqual(expect.objectContaining({
        name: 'Operación desde estudio', surgeon: 'Álvarez', institution: 'Institución nueva',
    })));
});
