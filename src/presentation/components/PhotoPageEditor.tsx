import {useEffect, useLayoutEffect, useRef, useState} from 'preact/hooks';
import {FULL_PHOTO, isFullPhoto, isValidPhotoCrop, loadPhotoPage, renderPhotoPage} from '@data/photo-page-image';
import type {PhotoAdjustment, PhotoPoint} from '@data/photo-page-image';
import type {PhotoPage} from '@data/photo-pages-pdf';
import {useFocusTrap} from '../utils/focusTrap';

const CORNER_LABELS = [
    'Esquina superior izquierda', 'Esquina superior derecha',
    'Esquina inferior derecha', 'Esquina inferior izquierda',
];
const PREVIEW_SIDE = 900;
const LOUPE_CSS_SIZE = 116;
const LOUPE_CANVAS_SIZE = LOUPE_CSS_SIZE * 2;
const LOUPE_ZOOM = 2.5;
const ARROW_STEPS: Record<string, PhotoPoint> = {
    ArrowLeft: {x: -1, y: 0}, ArrowRight: {x: 1, y: 0},
    ArrowUp: {x: 0, y: -1}, ArrowDown: {x: 0, y: 1},
};
const clamp = (value: number) => Math.max(0, Math.min(1, value));

interface DragState {
    pointerId: number;
    index: number;
    offsetX: number;
    offsetY: number;
}

interface PhotoPageEditorProps {
    page: PhotoPage;
    onApply: (adjustment?: PhotoAdjustment) => void;
    onCancel: () => void;
}

export function PhotoPageEditor({page, onApply, onCancel}: PhotoPageEditorProps) {
    const dialogRef = useRef<HTMLDialogElement>(null);
    const frameRef = useRef<HTMLDivElement>(null);
    const originalRef = useRef<HTMLCanvasElement>(null);
    const resultRef = useRef<HTMLCanvasElement>(null);
    const loupeRef = useRef<HTMLCanvasElement>(null);
    const dragRef = useRef<DragState | null>(null);
    const [image, setImage] = useState<HTMLImageElement | null>(null);
    const [crop, setCrop] = useState(page.adjustment?.crop ?? FULL_PHOTO);
    const [activeCorner, setActiveCorner] = useState<number | null>(null);
    const [reduceShadows, setReduceShadows] = useState(page.adjustment?.reduceShadows ?? false);
    const [showResult, setShowResult] = useState(false);
    const [loadError, setLoadError] = useState(false);
    const [previewError, setPreviewError] = useState(false);
    const [renderingPreview, setRenderingPreview] = useState(false);

    useFocusTrap(dialogRef);

    useLayoutEffect(() => {
        const dialog = dialogRef.current;
        if (dialog && !dialog.open) dialog.showModal();
        return () => {
            if (dialog?.open) dialog.close();
        };
    }, []);

    useEffect(() => {
        let active = true;
        void loadPhotoPage(page.file).then(photo => {
            if (active) setImage(photo);
        }, () => {
            if (active) setLoadError(true);
        });
        return () => { active = false; };
    }, [page.file]);

    useLayoutEffect(() => {
        if (!image || !originalRef.current) return;
        try {
            renderPhotoPage(image, originalRef.current, PREVIEW_SIDE);
        } catch {
            setLoadError(true);
        }
    }, [image]);

    useEffect(() => {
        if (!showResult) {
            setPreviewError(false);
            setRenderingPreview(false);
            return;
        }
        if (!image || !resultRef.current) return;
        const canvas = resultRef.current;
        let active = true;
        setRenderingPreview(true);
        setPreviewError(false);
        const frame = requestAnimationFrame(() => {
            if (!active) return;
            try {
                renderPhotoPage(image, canvas, PREVIEW_SIDE, {crop, reduceShadows});
                setPreviewError(false);
            } catch {
                setPreviewError(true);
            } finally {
                setRenderingPreview(false);
            }
        });
        return () => {
            active = false;
            cancelAnimationFrame(frame);
        };
    }, [image, showResult, crop, reduceShadows]);

    useLayoutEffect(() => {
        if (activeCorner === null || showResult || !image || !loupeRef.current) return;
        const canvas = loupeRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const size = LOUPE_CANVAS_SIZE;
        ctx.fillStyle = '#18181b';
        ctx.fillRect(0, 0, size, size);

        const curr = crop[activeCorner]!;
        const displayedWidth = frameRef.current?.getBoundingClientRect().width || Math.min(PREVIEW_SIDE, image.naturalWidth);
        const pxPerDisplayPx = displayedWidth > 0 ? image.naturalWidth / displayedWidth : 1;
        const sourceSize = Math.max(1, (LOUPE_CSS_SIZE / LOUPE_ZOOM) * pxPerDisplayPx);
        const scale = size / sourceSize;

        ctx.save();
        ctx.imageSmoothingQuality = 'high';
        ctx.translate(size / 2 - curr.x * image.naturalWidth * scale, size / 2 - curr.y * image.naturalHeight * scale);
        ctx.scale(scale, scale);
        ctx.drawImage(image, 0, 0);
        ctx.restore();

        const prev = crop[(activeCorner + 3) % 4]!;
        const next = crop[(activeCorner + 1) % 4]!;
        const toLoupe = (pt: PhotoPoint) => ({
            x: size / 2 + (pt.x - curr.x) * image.naturalWidth * scale,
            y: size / 2 + (pt.y - curr.y) * image.naturalHeight * scale,
        });
        const prevPt = toLoupe(prev);
        const nextPt = toLoupe(next);

        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(prevPt.x, prevPt.y);
        ctx.lineTo(size / 2, size / 2);
        ctx.lineTo(nextPt.x, nextPt.y);
        ctx.strokeStyle = 'rgb(0 0 0 / 55%)';
        ctx.lineWidth = 7;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(prevPt.x, prevPt.y);
        ctx.lineTo(size / 2, size / 2);
        ctx.lineTo(nextPt.x, nextPt.y);
        ctx.strokeStyle = '#2dd4bf';
        ctx.lineWidth = 4;
        ctx.stroke();
    }, [image, crop, activeCorner, showResult]);

    function moveCorner(index: number, position: PhotoPoint) {
        setCrop(previous => {
            const next = [...previous] as [PhotoPoint, PhotoPoint, PhotoPoint, PhotoPoint];
            next[index] = {x: clamp(position.x), y: clamp(position.y)};
            return isValidPhotoCrop(next) ? next : previous;
        });
    }

    function apply() {
        const dialog = dialogRef.current;
        if (dialog?.open) dialog.close();
        onApply(isFullPhoto(crop) && !reduceShadows ? undefined : {crop, reduceShadows});
    }

    function cancel() {
        const dialog = dialogRef.current;
        if (dialog?.open) dialog.close();
        onCancel();
    }

    const polygon = crop.map(({x, y}) => `${x * 100}% ${y * 100}%`);
    const outlinePoints = crop.map(({x, y}) => `${x * 100},${y * 100}`).join(' ');
    const hasPhoto = Boolean(image) && !loadError;

    return <dialog ref={dialogRef} className="dialog photo-page-editor"
                               aria-labelledby="photo-page-title"
                               onKeyDown={event => {
                                   if (event.key === 'Tab') event.stopPropagation();
                               }}
                               onCancel={event => {
                                   event.preventDefault();
                                   event.stopPropagation();
                                   cancel();
                               }}>
        <div className="dialog-heading">
            <div>
                <h2 id="photo-page-title">Editar foto</h2>
                <p className="photo-filename">{page.file.name}</p>
            </div>
            <button type="button" className="icon-button" aria-label="Cerrar" onClick={cancel}>
                <svg className="icon" aria-hidden="true">
                    <use href="#i-close"/>
                </svg>
            </button>
        </div>
        {loadError && <p className="hint" role="alert">No se pudo abrir la foto. Elegí una imagen JPEG o PNG válida.</p>}
        {!image && !loadError && <p className="hint" role="status">Abriendo foto…</p>}
        {hasPhoto && <>
            <div className="dropzone-actions photo-edit-tools">
                <button type="button" className={showResult ? 'button ghost' : 'button secondary'}
                        aria-pressed={!showResult} onClick={() => setShowResult(false)}>Ajustar recorte</button>
                <button type="button" className={showResult ? 'button secondary' : 'button ghost'}
                        aria-pressed={showResult} onClick={() => setShowResult(true)}>Ver resultado</button>
            </div>
            <div className="photo-edit-stage">
                <div ref={frameRef} className="photo-crop-frame" hidden={showResult} style={{
                    '--photo-ratio': image ? image.naturalWidth / image.naturalHeight : 1,
                    '--photo-width': `${Math.min(PREVIEW_SIDE, image?.naturalWidth ?? 0)}px`,
                }}>
                    <canvas ref={originalRef} role="img" aria-label="Foto original"/>
                    <div className="photo-crop-mask" aria-hidden="true" style={{
                        clipPath: `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${polygon.join(', ')}, ${polygon[0]})`,
                    }}/>
                    <svg className="photo-crop-outline" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                        <polygon points={outlinePoints} vectorEffect="non-scaling-stroke"/>
                    </svg>
                    {crop.map(({x, y}, index) => <button
                        key={index} type="button" className="photo-crop-corner"
                        aria-label={CORNER_LABELS[index]}
                        aria-describedby="photo-crop-help"
                        style={{left: `${x * 100}%`, top: `${y * 100}%`}}
                        onPointerDown={event => {
                            if (!event.isPrimary || event.button !== 0) return;
                            const bounds = frameRef.current?.getBoundingClientRect();
                            if (!bounds?.width || !bounds.height) return;
                            dragRef.current = {
                                pointerId: event.pointerId,
                                index,
                                offsetX: (event.clientX - bounds.left) / bounds.width - x,
                                offsetY: (event.clientY - bounds.top) / bounds.height - y,
                            };
                            event.currentTarget.setPointerCapture(event.pointerId);
                            setActiveCorner(index);
                        }}
                        onPointerMove={event => {
                            const drag = dragRef.current;
                            if (!drag || drag.pointerId !== event.pointerId || drag.index !== index) return;
                            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
                            const bounds = frameRef.current?.getBoundingClientRect();
                            if (!bounds?.width || !bounds.height) return;
                            moveCorner(index, {
                                x: (event.clientX - bounds.left) / bounds.width - drag.offsetX,
                                y: (event.clientY - bounds.top) / bounds.height - drag.offsetY,
                            });
                        }}
                        onPointerUp={event => {
                            if (dragRef.current?.pointerId === event.pointerId) {
                                dragRef.current = null;
                                setActiveCorner(null);
                            }
                        }}
                        onPointerCancel={event => {
                            if (dragRef.current?.pointerId === event.pointerId) {
                                dragRef.current = null;
                                setActiveCorner(null);
                            }
                        }}
                        onKeyDown={event => {
                            const direction = ARROW_STEPS[event.key];
                            if (!direction) return;
                            event.preventDefault();
                            const step = event.shiftKey ? 0.05 : 0.01;
                            moveCorner(index, {x: x + step * direction.x, y: y + step * direction.y});
                        }}
                    />)}
                </div>
                {showResult && <canvas ref={resultRef} hidden={previewError}
                                       aria-busy={renderingPreview ? 'true' : 'false'}
                                       role="img" aria-label="Vista previa de la foto editada"/>}
                {!showResult && activeCorner !== null && (
                    <div
                        className="photo-crop-loupe"
                        data-side={crop[activeCorner]!.x < 0.5 ? 'right' : 'left'}
                        aria-hidden="true"
                    >
                        <canvas ref={loupeRef} width={LOUPE_CANVAS_SIZE} height={LOUPE_CANVAS_SIZE}/>
                    </div>
                )}
            </div>
            {!showResult && <p className="hint" id="photo-crop-help">
                Arrastrá las cuatro esquinas hasta los bordes de la hoja. También podés moverlas con las flechas del teclado (Shift para pasos más grandes).
            </p>}
            {showResult && previewError && <p className="hint" role="alert">No se pudo generar la vista previa.</p>}
            <div className="dropzone-actions photo-edit-tools">
                <label className="photo-shadow-option">
                    <input type="checkbox" checked={reduceShadows} onChange={event => {
                        const checked = event.currentTarget.checked;
                        setReduceShadows(checked);
                        if (checked) setShowResult(true);
                    }}/>
                    Reducir sombras
                </label>
                <button type="button" className="button ghost" disabled={isFullPhoto(crop) && !reduceShadows}
                        onClick={() => {
                            setCrop(FULL_PHOTO);
                            setReduceShadows(false);
                            setShowResult(false);
                            setPreviewError(false);
                        }}>Restablecer</button>
            </div>
        </>}
        <div className="dialog-actions">
            <button type="button" className="button secondary" onClick={cancel}>Cancelar</button>
            <button type="button" className="button primary" disabled={!hasPhoto || previewError}
                    onClick={apply}>Aplicar cambios</button>
        </div>
    </dialog>;
}
