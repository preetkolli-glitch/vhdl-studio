import { SchematicGraph } from '../../compiler/schematic';

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function serializeSchematicSvg(svgEl: SVGSVGElement, graph: SchematicGraph): string {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  const w = Math.max(320, Math.ceil(graph.width + 48));
  const h = Math.max(200, Math.ceil(graph.height + 48));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  clone.setAttribute('viewBox', `0 0 ${w} ${h}`);
  clone.style.backgroundImage = 'none';
  clone.style.backgroundColor = '#1e1e1e';

  // Reset pan/zoom transform so the full circuit exports cleanly
  const topG = clone.querySelector('g');
  if (topG) {
    topG.setAttribute('transform', 'translate(24, 24) scale(1)');
  }

  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  bg.setAttribute('x', '0');
  bg.setAttribute('y', '0');
  bg.setAttribute('width', String(w));
  bg.setAttribute('height', String(h));
  bg.setAttribute('fill', '#1e1e1e');
  clone.insertBefore(bg, clone.firstChild);

  return new XMLSerializer().serializeToString(clone);
}

export function exportSchematicSvg(
  svgEl: SVGSVGElement | null,
  graph: SchematicGraph,
  onStatus?: (msg: string) => void
): void {
  if (!svgEl || graph.nodes.length === 0) {
    onStatus?.('Nothing to export');
    return;
  }
  const svgStr = serializeSchematicSvg(svgEl, graph);
  const filename = `${graph.entityName || 'circuit'}_schematic.svg`;
  if (window.vhdlAndroid?.saveFile) {
    window.vhdlAndroid.saveFile(filename, 'image/svg+xml', svgStr);
    return;
  }
  downloadBlob(new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }), filename);
  onStatus?.(`Exported ${filename}`);
}

export function exportSchematicPng(
  svgEl: SVGSVGElement | null,
  graph: SchematicGraph,
  onStatus?: (msg: string) => void
): void {
  if (!svgEl || graph.nodes.length === 0) {
    onStatus?.('Nothing to export');
    return;
  }
  const svgStr = serializeSchematicSvg(svgEl, graph);
  const w = Math.max(320, Math.ceil(graph.width + 48));
  const h = Math.max(200, Math.ceil(graph.height + 48));
  const filename = `${graph.entityName || 'circuit'}_schematic.png`;

  const img = new Image();
  const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  img.onload = () => {
    try {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = w * scale;
      canvas.height = h * scale;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        onStatus?.('PNG export unavailable');
        return;
      }
      ctx.fillStyle = '#1e1e1e';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);

      if (window.vhdlAndroid?.saveBase64File) {
        const dataUrl = canvas.toDataURL('image/png');
        const base64 = dataUrl.split(',')[1] || '';
        window.vhdlAndroid.saveBase64File(filename, 'image/png', base64);
      } else {
        canvas.toBlob((pngBlob) => {
          if (pngBlob) {
            downloadBlob(pngBlob, filename);
            onStatus?.(`Exported ${filename}`);
          }
        }, 'image/png');
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    onStatus?.('PNG export failed');
  };
  img.src = url;
}
