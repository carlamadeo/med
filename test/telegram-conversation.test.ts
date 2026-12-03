import {describe, expect, it, vi} from 'vitest';
import {createConversation, type BotState} from '../src/bot/conversation';

function fixture() {
    const state: BotState = {};
    const send = vi.fn();
    const reserve = vi.fn(async () => 'reserved');
    const save = vi.fn(async () => 'Guardado.');
    const analyze = vi.fn(async () => ({date: '2026-11-10', types: ['Ecografía'], doctor: 'Dra. Pérez'}));
    const talk = createConversation(state, {
        send, reserve, save, analyze, persist: async () => {
        }, today: () => '2026-11-21'
    });
    const message = (text: string, id = 10) => talk({id, text});
    return {state, send, reserve, save, analyze, message, talk};
}

describe('bot de Telegram', () => {
    it('confirma un PDF con visor y rechaza botones de una revisión anterior', async () => {
        const {state, talk, save, send} = fixture();
        await talk({id: 1, document: {id: 'pdf', name: 'Informe.pdf'}, text: 'https://portal.example/visor?a=1'});
        expect(state.draft?.fields).toMatchObject({viewer: 'https://portal.example/visor?a=1', types: ['Ecografía']});
        expect(save).not.toHaveBeenCalled();
        await talk({id: 2, action: 'viewer:1:0'});
        await talk({id: 3, text: 'https://portal.example/otro'});
        await talk({id: 4, action: 'save:1:0'});
        expect(save).not.toHaveBeenCalled();
        await talk({id: 5, action: 'save:1:1'});
        expect(save).toHaveBeenCalledWith(expect.objectContaining({
            recordId: 'reserved',
            fields: expect.objectContaining({viewer: 'https://portal.example/otro'})
        }));
        expect(send).toHaveBeenLastCalledWith('Guardado.');
    });

    it('permite completar o cancelar un estudio con solo el enlace', async () => {
        const {message, talk, state, save} = fixture();
        await message('https://portal.example/visor');
        await talk({id: 11, action: 'save:10:0'});
        expect(save).not.toHaveBeenCalled();
        await message('Nombre: Informe\nFecha: 10/11/2026\nTipo: Mamografía', 12);
        expect(state.draft?.fields).toMatchObject({date: '2026-11-10', types: ['Mamografía']});
        await talk({id: 13, action: 'cancel:10:1'});
        expect(state.draft).toBeUndefined();
        expect(save).not.toHaveBeenCalled();
    });

    it('confirma un turno escrito y conserva el ID en un reintento', async () => {
        const {message, talk, state, save, reserve} = fixture();
        await message('Turno con la Dra. Pérez el martes a las 15:30 en el Hospital Italiano');
        expect(state.draft?.fields).toMatchObject({
            date: '2026-11-24',
            time: '15:30',
            professional: 'Dra. Pérez',
            location: 'el Hospital Italiano'
        });
        save.mockRejectedValueOnce(new Error('Prueba'));
        await talk({id: 11, action: 'save:10:0'});
        expect(save).toHaveBeenCalledTimes(1);
        expect(state.draft?.recordId).toBe('reserved');
        await talk({id: 12, action: 'save:10:0'});
        expect(reserve).toHaveBeenCalledTimes(1);
        expect(save).toHaveBeenCalledTimes(2);
    });
});


describe('bot photo intake and quick commands', () => {
    it('extracts the largest photo from a Telegram update', async () => {
        const {incoming} = await import('../src/bot/telegram');
        const msg = incoming({
            update_id: 99,
            message: {
                chat: {id: 1, type: 'private'},
                photo: [
                    {file_id: 'small', width: 90, height: 90, file_size: 1200},
                    {file_id: 'large', width: 1280, height: 960, file_size: 48000},
                ],
                caption: 'Análisis de sangre',
            },
        });
        expect(msg).toEqual({
            id: 99,
            text: 'Análisis de sangre',
            document: {id: 'large', name: 'Foto.jpg', mimeType: 'image/jpeg'},
        });
    });

    it('handles /proximo, /buscar and /episodio commands', async () => {
        const send = vi.fn(async () => undefined);
        const nextAppointment = vi.fn(async () => ({
            id: 'ap-1', date: '2026-06-15', time: '09:30', timeZone: 'America/Argentina/Buenos_Aires',
            professional: 'Dra. Clínica', specialty: 'Clínica Médica', location: 'Consultorio 4',
            notes: '', status: 'scheduled' as const, cost: null, coverage: null, revision: '1',
        }));
        const searchStudies = vi.fn(async () => ([
            {
                id: 'st-1', driveFileId: 'st-1', title: 'Glucemia en ayunas', date: '2026-05-01',
                types: ['Análisis'], doctor: 'Dr. Lab', portal: '', viewer: '', reportName: '',
                hasPdf: false, driveModifiedTime: '', revision: '1',
            },
        ]));
        const addEpisodeNote = vi.fn(async () => ({illness: 'Gripe'}));
        const talk = createConversation({}, {
            send,
            persist: async () => undefined,
            analyze: vi.fn(async () => ({})),
            reserve: vi.fn(async () => 'reserved'),
            save: vi.fn(async () => 'Guardado.'),
            today: () => '2026-05-20',
            nextAppointment,
            searchStudies,
            addEpisodeNote,
        });

        await talk({id: 1, text: '/proximo'});
        expect(send).toHaveBeenLastCalledWith(expect.stringContaining('Dra. Clínica'));

        await talk({id: 2, text: '/buscar glucemia'});
        expect(searchStudies).toHaveBeenCalledWith('glucemia');
        expect(send).toHaveBeenLastCalledWith(expect.stringContaining('Glucemia en ayunas'));

        await talk({id: 3, text: '/episodio Fiebre 38°'});
        expect(addEpisodeNote).toHaveBeenCalledWith('Fiebre 38°', '2026-05-20');
        expect(send).toHaveBeenLastCalledWith(expect.stringContaining('Gripe'));
    });
});
