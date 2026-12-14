import {useEffect, useRef, useState} from 'preact/hooks';
import {renderDocumentPages} from '@data/pdf-print';

interface DocumentPreviewPaneProps {
    file: File;
    title?: string;
}

export function DocumentPreviewPane({file, title}: DocumentPreviewPaneProps) {
    const [pages, setPages] = useState<string[] | null>(null);
    const [error, setError] = useState('');
    const [pageIndex, setPageIndex] = useState(0);
    const [zoom, setZoom] = useState(1);
    const [rotation, setRotation] = useState(0);
    const [imageSize, setImageSize] = useState<{url: string; width: number; height: number} | null>(null);
    const [dragging, setDragging] = useState(false);
    const stageRef = useRef<HTMLDivElement>(null);
    const drag = useRef<{
        pointerId: number; x: number; y: number; scrollLeft: number; scrollTop: number;
    } | null>(null);

    useEffect(() => {
        const controller = new AbortController();
        const {signal} = controller;
        let activeUrls: string[] = [];
        setPages(null);
        setError('');
        setPageIndex(0);
        setZoom(1);
        setRotation(0);

        void renderDocumentPages(file, signal).then(urls => {
            if (signal.aborted) {
                urls.forEach(url => URL.revokeObjectURL(url));
                return;
            }
            activeUrls = urls;
            setPages(urls);
        }).catch(() => {
            if (signal.aborted) return;
            setError('No se pudo mostrar el documento en la vista previa.');
        });

        return () => {
            controller.abort();
            activeUrls.forEach(url => URL.revokeObjectURL(url));
        };
    }, [file]);

    const total = pages?.length ?? 0;
    const safeIndex = Math.min(pageIndex, Math.max(0, total - 1));
    const currentUrl = pages?.[safeIndex];
    const quarterTurn = rotation % 180 !== 0 && imageSize?.url === currentUrl ? imageSize : null;

    useEffect(() => {
        const stage = stageRef.current;
        if (stage) {
            stage.scrollLeft = 0;
            stage.scrollTop = 0;
        }
    }, [currentUrl]);

    function startDrag(event: PointerEvent) {
        const stage = stageRef.current;
        if (!stage || event.pointerType !== 'mouse' || event.button !== 0 ||
            !(event.target instanceof HTMLImageElement) ||
            (stage.scrollWidth <= stage.clientWidth && stage.scrollHeight <= stage.clientHeight)) return;
        event.preventDefault();
        stage.focus({preventScroll: true});
        stage.setPointerCapture(event.pointerId);
        drag.current = {
            pointerId: event.pointerId, x: event.clientX, y: event.clientY,
            scrollLeft: stage.scrollLeft, scrollTop: stage.scrollTop,
        };
        setDragging(true);
    }

    function moveDrag(event: PointerEvent) {
        const stage = stageRef.current;
        const active = drag.current;
        if (!stage || !active || active.pointerId !== event.pointerId) return;
        stage.scrollLeft = active.scrollLeft + active.x - event.clientX;
        stage.scrollTop = active.scrollTop + active.y - event.clientY;
    }

    function endDrag(event: PointerEvent) {
        if (drag.current?.pointerId !== event.pointerId) return;
        drag.current = null;
        setDragging(false);
    }

    return (
        <div className="doc-preview">
            <div className="doc-preview-toolbar" role="toolbar" aria-label="Controles del visor">
                {total > 1 && (
                    <div className="doc-preview-group">
                        <button type="button" className="button secondary button-sm"
                                disabled={safeIndex <= 0}
                                onClick={() => setPageIndex(current => Math.max(0, current - 1))}>
                            Anterior
                        </button>
                        <span className="doc-preview-status" aria-live="polite">
                            Página {safeIndex + 1} de {total}
                        </span>
                        <button type="button" className="button secondary button-sm"
                                disabled={safeIndex >= total - 1}
                                onClick={() => setPageIndex(current => Math.min(total - 1, current + 1))}>
                            Siguiente
                        </button>
                    </div>
                )}
                <div className="doc-preview-group">
                    <button type="button" className="button secondary button-sm"
                            aria-label="Alejar" disabled={zoom <= 0.75}
                            onClick={() => setZoom(value => Math.max(0.75, Number((value - 0.25).toFixed(2))))}>
                        −
                    </button>
                    <span className="doc-preview-status">{Math.round(zoom * 100)}%</span>
                    <button type="button" className="button secondary button-sm"
                            aria-label="Acercar" disabled={zoom >= 2.5}
                            onClick={() => setZoom(value => Math.min(2.5, Number((value + 0.25).toFixed(2))))}>
                        +
                    </button>
                    <button type="button" className="button secondary button-sm"
                            aria-label="Rotar 90 grados"
                            onClick={() => setRotation(deg => (deg + 90) % 360)}>
                        Rotar 90°
                    </button>
                </div>
            </div>
            <div
                className="doc-preview-stage"
                ref={stageRef}
                role="region"
                aria-label="Página del documento"
                tabIndex={currentUrl ? 0 : undefined}
                data-zoomed={zoom > 1}
                data-dragging={dragging}
                onPointerDown={startDrag}
                onPointerMove={moveDrag}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onLostPointerCapture={endDrag}
            >
                {error ? (
                    <p className="form-error" role="alert">{error}</p>
                ) : !currentUrl ? (
                    <p className="doc-preview-loading" role="status">Cargando vista previa…</p>
                ) : (
                    <div
                        className="doc-preview-page"
                        style={{
                            width: `${Math.round(zoom * 100)}%`,
                            aspectRatio: quarterTurn ? `${quarterTurn.height} / ${quarterTurn.width}` : undefined,
                        }}
                    >
                        <img
                            key={currentUrl}
                            className="doc-preview-image"
                            src={currentUrl}
                            alt={title ? `${title}, página ${safeIndex + 1}` : `Página ${safeIndex + 1} de ${file.name}`}
                            draggable={false}
                            data-quarter-turn={Boolean(quarterTurn)}
                            onLoad={({currentTarget: image}) => {
                                if (image.naturalWidth && image.naturalHeight) {
                                    setImageSize({url: currentUrl, width: image.naturalWidth, height: image.naturalHeight});
                                }
                            }}
                            style={{
                                width: quarterTurn ? `${100 * quarterTurn.width / quarterTurn.height}%` : undefined,
                                transform: rotation ? `rotate(${rotation}deg)` : undefined,
                            }}
                        />
                    </div>
                )}
            </div>
        </div>
    );
}
