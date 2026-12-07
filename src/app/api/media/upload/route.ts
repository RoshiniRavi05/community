import { NextResponse } from 'next/server';
import { requireSessionUser } from '@/lib/auth/session';
import { getSupabaseAdmin } from '@/lib/db/supabase';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const MEDIA_BUCKET = 'campaign-media';

const MIME_TO_MEDIA_TYPE: Record<string, 'image' | 'video' | 'document'> = {
  'image/jpeg': 'image',
  'image/jpg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'application/pdf': 'document',
  'video/mp4': 'video'
};

export async function POST(req: Request) {
  try {
    const auth = await requireSessionUser(req);
    if ('response' in auth) return auth.response;

    const formData = await req.formData();
    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: 'Please select an image, PDF, or MP4 file.' }, { status: 400 });
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: 'File exceeds the 5 MB upload limit. Please compress or use a smaller file.' },
        { status: 400 }
      );
    }

    const mimeType = (file.type || '').toLowerCase();
    const inferredMediaType =
      MIME_TO_MEDIA_TYPE[mimeType] ||
      (file.name.toLowerCase().endsWith('.pdf') ? 'document' : undefined);

    if (!inferredMediaType) {
      return NextResponse.json(
        { error: 'Unsupported file type. Allowed: PNG, JPG, WEBP, GIF, PDF, or MP4.' },
        { status: 400 }
      );
    }

    const effectiveMime =
      mimeType || (inferredMediaType === 'document' ? 'application/pdf' : 'image/png');
    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Magic-byte signature check prevents disguised HTML/script uploads
    const hasValidMagic = (() => {
      if (buffer.length < 4) return false;
      if (effectiveMime === 'application/pdf') {
        return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
      }
      if (effectiveMime === 'image/png') {
        return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
      }
      if (effectiveMime === 'image/jpeg' || effectiveMime === 'image/jpg') {
        return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
      }
      if (effectiveMime === 'image/gif') {
        const hdr = buffer.subarray(0, 4).toString('ascii');
        return hdr === 'GIF8';
      }
      if (effectiveMime === 'image/webp') {
        return (
          buffer.length >= 12 &&
          buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
          buffer.subarray(8, 12).toString('ascii') === 'WEBP'
        );
      }
      if (effectiveMime === 'video/mp4') {
        return buffer.length >= 8 && buffer.subarray(4, 8).toString('ascii') === 'ftyp';
      }
      return false;
    })();

    if (!hasValidMagic) {
      return NextResponse.json(
        { error: 'File contents do not match declared image, PDF, or MP4 signature.' },
        { status: 400 }
      );
    }

    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');

    const admin = getSupabaseAdmin();
    if (admin) {
      try {
        const { data: buckets } = await admin.storage.listBuckets();
        const exists = buckets?.some((b) => b.name === MEDIA_BUCKET);
        if (!exists) {
          await admin.storage.createBucket(MEDIA_BUCKET, { public: true });
        }

        const storagePath = `campaigns/${Date.now()}_${safeName}`;
        const { error: uploadErr } = await admin.storage
          .from(MEDIA_BUCKET)
          .upload(storagePath, buffer, { contentType: effectiveMime, upsert: false });

        if (!uploadErr) {
          const { data: pub } = admin.storage.from(MEDIA_BUCKET).getPublicUrl(storagePath);
          if (pub?.publicUrl) {
            return NextResponse.json({
              success: true,
              url: pub.publicUrl,
              fileName: file.name,
              mediaType: inferredMediaType,
              storage: 'supabase'
            });
          }
        }
      } catch (storageErr) {
        console.warn('[MediaUpload] Supabase storage fallback to inline data URL:', storageErr);
      }
    }

    const dataUrl = `data:${effectiveMime};base64,${buffer.toString('base64')}`;
    return NextResponse.json({
      success: true,
      url: dataUrl,
      fileName: file.name,
      mediaType: inferredMediaType,
      storage: 'inline'
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Media upload failed' },
      { status: 500 }
    );
  }
}
