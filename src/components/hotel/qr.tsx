'use client';

/** QR codes: printing labels, and reading them. A label holds only the asset's link, never its details. */

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FormDialog } from '@/components/shared/form-dialog';
import { useToast } from '@/hooks/use-toast';
import { errorText, hotelGet } from './api';
import { Tick } from './kit';

const assetUrl = (id: string) => `${window.location.origin}/hotel-management/assets/${id}`;
const escape = (value: string) => value.replace(/[&<>"']/g, (mark) => `&#${mark.charCodeAt(0)};`);

const SIZES = { small: ['Small, 50 × 25 mm', 50, 25], medium: ['Medium, 70 × 35 mm', 70, 35], large: ['Large, 100 × 50 mm', 100, 50] } as const;
export interface LabelAsset { id: string; code: string; name: string; hotel: string; location: string }

export function LabelsDialog({ assets, onClose }: { assets: LabelAsset[]; onClose: () => void }) {
  const { toast } = useToast();
  const [size, setSize] = useState<keyof typeof SIZES>('medium');
  const [place, setPlace] = useState(false);
  const [busy, setBusy] = useState(false);
  const print = async () => {
    // Opened inside the click, before anything is awaited, or the browser blocks it.
    const page = window.open('', '_blank', 'width=900,height=700');
    if (!page) return void toast({ title: 'The labels could not open', description: 'Allow pop-ups for this site and try again.', variant: 'destructive' });
    setBusy(true);
    try {
      const { default: QRCode } = await import('qrcode');
      const [, width, height] = SIZES[size];
      const codes = await Promise.all(assets.map((asset) => QRCode.toString(assetUrl(asset.id), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })));
      page.document.open();
      page.document.write(`<!DOCTYPE html><html><head><title>Asset labels</title><style>@page{margin:8mm}body{margin:0;font-family:Arial,sans-serif;color:#000;display:flex;flex-wrap:wrap;gap:3mm}.l{box-sizing:border-box;width:${width}mm;height:${height}mm;border:.2mm solid #999;border-radius:1mm;padding:1.5mm;display:flex;gap:2mm;align-items:center;break-inside:avoid;overflow:hidden}.q{flex:0 0 ${height - 4}mm;height:${height - 4}mm}.q svg{width:100%;height:100%}.t{min-width:0;font-size:${height / 11}mm;line-height:1.25;overflow-wrap:anywhere}.t b{display:block;font-size:${height / 8}mm}</style></head><body>${assets.map((asset, index) => `<div class="l"><div class="q">${codes[index]}</div><div class="t"><b>${escape(asset.code)}</b>${escape(asset.name.slice(0, 60))}<br>${escape(asset.hotel)}${place && asset.location ? `<br>${escape(asset.location)}` : ''}</div></div>`).join('')}</body></html>`);
      page.document.close();
      setTimeout(() => { page.focus(); page.print(); }, 200);
      onClose();
    } catch (error) {
      page.close();
      toast({ title: 'The labels were not made', description: errorText(error), variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title={assets.length === 1 ? `Label for ${assets[0].code}` : `${assets.length} asset labels`} size="sm" submitLabel="Print" submitting={busy} onSubmit={print}>
      <div className="space-y-1.5"><Label htmlFor="label-size">Label size</Label><Select value={size} onValueChange={(value) => setSize(value as keyof typeof SIZES)}><SelectTrigger id="label-size"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(SIZES).map(([key, [label]]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></div>
      <Tick checked={place} onChange={setPlace} label="Print the present location too" />
    </FormDialog>
  );
}

interface Detector { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
type DetectorClass = new (options: { formats: string[] }) => Detector;

/** The asset a label points at: its link's last part, or a code typed by hand. */
export const scannedAsset = (text: string) => { const link = text.trim().match(/\/hotel-management\/assets\/([^/?#\s]+)/); return link ? decodeURIComponent(link[1]) : text.trim(); };

export function ScanDialog({ onClose, onFound }: { onClose: () => void; /** Given: hands over the asset's id and stays on the page. */ onFound?: (assetId: string) => void }) {
  const router = useRouter();
  const video = useRef<HTMLVideoElement>(null);
  const [code, setCode] = useState('');
  const [camera, setCamera] = useState<'starting' | 'on' | 'unsupported' | 'refused'>('starting');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lookUp = async (text: string) => {
    const wanted = scannedAsset(text);
    if (!wanted) return;
    setBusy(true);
    setError(null);
    try {
      const { asset } = await hotelGet<{ asset: { id: string } }>(`assets/${encodeURIComponent(wanted)}`);
      if (onFound) onFound(asset.id); else router.push(`/hotel-management/assets/${asset.id}`);
      onClose();
    } catch (caught) {
      setError(errorText(caught));
      setBusy(false);
    }
  };
  const latest = useRef(lookUp);
  useEffect(() => { latest.current = lookUp; });

  useEffect(() => {
    const Reader = (window as unknown as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = '';
    const start = async () => {
      if (!Reader || !navigator.mediaDevices?.getUserMedia) return setCamera('unsupported');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (stopped || !video.current) return stream.getTracks().forEach((track) => track.stop());
        video.current.srcObject = stream;
        await video.current.play();
        setCamera('on');
        const reader = new Reader({ formats: ['qr_code'] });
        const look = async () => {
          if (stopped || !video.current) return;
          const [found] = await reader.detect(video.current).catch(() => []);
          if (found?.rawValue && found.rawValue !== last) { last = found.rawValue; await latest.current(found.rawValue); }
          if (!stopped) timer = setTimeout(look, 250);
        };
        void look();
      } catch { if (!stopped) setCamera('refused'); }
    };
    void start();
    return () => { stopped = true; clearTimeout(timer); stream?.getTracks().forEach((track) => track.stop()); };
  }, []);

  return (
    <FormDialog open onOpenChange={(open) => !open && onClose()} title="Scan an asset" size="sm" sheet submitLabel="Open" submitting={busy} submitDisabled={!code.trim()} onSubmit={() => lookUp(code)}>
      {camera !== 'unsupported' && camera !== 'refused' && <div className="relative aspect-square overflow-hidden rounded-lg bg-black"><video ref={video} muted playsInline className="h-full w-full object-cover" aria-label="Camera" />{camera === 'starting' && <Loader2 className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 animate-spin text-white" aria-hidden="true" />}</div>}
      {camera === 'unsupported' && <p className="text-sm text-muted-foreground">This browser cannot read codes itself. Point the phone’s own camera at the label and open the link it shows, or type the asset code.</p>}
      {camera === 'refused' && <p className="text-sm text-muted-foreground">The camera is not available. Allow it for this site, or type the asset code.</p>}
      {error && <p role="alert" className="text-sm text-rose-600">{error}</p>}
      <div className="space-y-1.5"><Label htmlFor="scan-code">Asset code</Label><Input id="scan-code" value={code} autoCapitalize="characters" placeholder="HTL01-AC-00001" onChange={(event) => setCode(event.target.value)} /></div>
    </FormDialog>
  );
}
export const ScanButton = ({ onFound, children = 'Scan' }: { onFound?: (assetId: string) => void; children?: string }) => { const [open, setOpen] = useState(false); return <><Button type="button" variant="outline" onClick={() => setOpen(true)}>{children}</Button>{open && <ScanDialog onClose={() => setOpen(false)} onFound={onFound} />}</>; };
