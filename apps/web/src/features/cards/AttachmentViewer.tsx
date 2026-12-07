import { Download, Maximize, Scan, X, ZoomIn, ZoomOut } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { IconButton } from "../../ui/primitives";

type Point = { x: number; y: number };
type Size = { width: number; height: number };

export function AttachmentViewer({
  name,
  preview,
  src,
  download,
  onClose,
}: {
  name: string;
  preview: "image" | "video";
  src: string;
  download: string;
  onClose: () => void;
}) {
  const [naturalSize, setNaturalSize] = useState<Size>();
  const [viewportSize, setViewportSize] = useState<Size>();
  const [zoom, setZoom] = useState<number>();
  const [failed, setFailed] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const anchor = useRef<Point | null>(null);
  const drag = useRef<{ pointer: number; start: Point; scroll: Point } | null>(null);
  const fit =
    naturalSize && viewportSize
      ? Math.min(1, viewportSize.width / naturalSize.width, viewportSize.height / naturalSize.height)
      : 1;
  const scale = zoom ?? fit;
  const min = Math.min(fit, 0.1);
  const max = 4;
  const ready = Boolean(naturalSize && viewportSize) && !failed;

  useLayoutEffect(() => {
    const node = viewport.current;
    (node ?? closeButton.current)?.focus();
    if (!node) return;
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = node;
      if (width && height) setViewportSize({ width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    const node = viewport.current;
    const center = anchor.current;
    if (!node || !center) return;
    anchor.current = null;
    node.scrollLeft = center.x * node.scrollWidth - node.clientWidth / 2;
    node.scrollTop = center.y * node.scrollHeight - node.clientHeight / 2;
  }, [scale]);

  function changeZoom(value?: number) {
    const node = viewport.current;
    if (!node || !ready) return;
    const next = value === undefined ? undefined : Math.min(max, Math.max(min, value));
    if (next === zoom) return;
    if ((next ?? fit) !== scale) {
      anchor.current = {
        x: (node.scrollLeft + node.clientWidth / 2) / node.scrollWidth,
        y: (node.scrollTop + node.clientHeight / 2) / node.scrollHeight,
      };
    }
    setZoom(next);
  }

  function keyboardZoom(event: KeyboardEvent<HTMLDivElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    switch (event.key) {
      case "+":
      case "=":
        changeZoom(scale * 1.25);
        break;
      case "-":
        changeZoom(scale / 1.25);
        break;
      case "0":
        changeZoom();
        break;
      default:
        return;
    }
    event.preventDefault();
  }

  function startPan(event: PointerEvent<HTMLDivElement>) {
    const node = event.currentTarget;
    if (
      event.pointerType !== "mouse" ||
      event.button !== 0 ||
      (node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight)
    )
      return;
    drag.current = {
      pointer: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      scroll: { x: node.scrollLeft, y: node.scrollTop },
    };
    node.setPointerCapture(event.pointerId);
  }

  function pan(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (event.pointerId !== current?.pointer) return;
    const node = event.currentTarget;
    node.scrollLeft = current.scroll.x + current.start.x - event.clientX;
    node.scrollTop = current.scroll.y + current.start.y - event.clientY;
  }

  return (
    <section className="attachment-viewer" aria-label={`Prévia de ${name}`}>
      <header className="attachment-viewer-header">
        <strong title={name}>{name}</strong>
        <div className="attachment-viewer-actions">
          {preview === "image" && (
            <div role="group" aria-label="Zoom da imagem" className="attachment-zoom">
              <IconButton
                label="Diminuir zoom"
                disabled={!ready}
                aria-disabled={ready && scale <= min}
                onClick={() => changeZoom(scale / 1.25)}
              >
                <ZoomOut />
              </IconButton>
              <output aria-label="Nível de zoom">{ready ? `${Math.round(scale * 100)}%` : "—"}</output>
              <IconButton
                label="Aumentar zoom"
                disabled={!ready}
                aria-disabled={ready && scale >= max}
                onClick={() => changeZoom(scale * 1.25)}
              >
                <ZoomIn />
              </IconButton>
              <IconButton
                label="Tamanho original"
                disabled={!ready}
                aria-pressed={zoom === 1}
                onClick={() => changeZoom(1)}
              >
                <Scan />
              </IconButton>
              <IconButton
                label="Ajustar à área"
                disabled={!ready}
                aria-pressed={zoom === undefined}
                onClick={() => changeZoom()}
              >
                <Maximize />
              </IconButton>
            </div>
          )}
          <a className="icon-button" aria-label={`Baixar ${name}`} title={`Baixar ${name}`} href={download}>
            <Download />
          </a>
          <IconButton
            ref={closeButton}
            label="Fechar visualização"
            onClick={onClose}
            onTooltipEscape={(event) => {
              event.preventDefault();
              onClose();
            }}
          >
            <X />
          </IconButton>
        </div>
      </header>
      {preview === "image" ? (
        <div
          ref={viewport}
          className="attachment-image-viewport"
          data-pannable={Boolean(
            ready &&
            naturalSize &&
            viewportSize &&
            (naturalSize.width * scale > viewportSize.width || naturalSize.height * scale > viewportSize.height),
          )}
          aria-label="Área da imagem"
          role="region"
          tabIndex={0}
          onKeyDown={keyboardZoom}
          onPointerDown={startPan}
          onPointerMove={pan}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
        >
          <div className="attachment-image-canvas">
            {failed ? (
              <p role="status">Não foi possível carregar a imagem.</p>
            ) : (
              <>
                {!ready && <p role="status">Carregando imagem…</p>}
                <img
                  hidden={!ready}
                  alt={name}
                  draggable={false}
                  src={src}
                  width={naturalSize ? Math.max(1, Math.round(naturalSize.width * scale)) : undefined}
                  height={naturalSize ? Math.max(1, Math.round(naturalSize.height * scale)) : undefined}
                  onLoad={(event) => {
                    const { naturalWidth: width, naturalHeight: height } = event.currentTarget;
                    setNaturalSize({ width, height });
                  }}
                  onError={() => setFailed(true)}
                />
              </>
            )}
          </div>
        </div>
      ) : (
        <video className="attachment-viewer-video" controls preload="metadata" aria-label={name} src={src} />
      )}
    </section>
  );
}
