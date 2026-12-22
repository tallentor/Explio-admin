import { useEffect, useState } from 'react';
import { SupabaseClient } from '@supabase/supabase-js';

export type Category = {
  id: string;
  name: string;
  slug: string;
  display_title: string | null;
  subtitle: string | null;
  card_color: string;
  sort_order: number;
  image_url: string | null;
  is_active: boolean;
};

const MAX_IMAGE_BYTES = 500_000;

async function optimizeImage(file: File) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) { bitmap.close(); throw new Error('Could not prepare this image.'); }
  try {
    let longestSide = Math.min(1400, Math.max(bitmap.width, bitmap.height));
    while (true) {
      const scale = Math.min(1, longestSide / Math.max(bitmap.width, bitmap.height));
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.86, 0.76, 0.66, 0.56, 0.46, 0.36]) {
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Could not compress this image.')), 'image/webp', quality));
        if (blob.size < MAX_IMAGE_BYTES) return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.webp', { type: 'image/webp' });
      }
      if (longestSide <= 240) break;
      longestSide = Math.max(240, Math.floor(longestSide * 0.8));
    }
  } finally { bitmap.close(); }
  throw new Error('Could not reduce this image below 500 KB.');
}

function slugify(value: string) {
  return value.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function CategoryManager({ client, onSaved }: { client: SupabaseClient; onSaved: () => Promise<void> }) {
  const [categories, setCategories] = useState<Category[]>([]);
  const [editing, setEditing] = useState<Category | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [color, setColor] = useState('#268FF0');
  const [order, setOrder] = useState('');
  const [active, setActive] = useState(true);
  const [image, setImage] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [imagePreview, setImagePreview] = useState('');

  const reloadCategories = async () => {
    const { data, error } = await client.from('categories')
      .select('id,name,slug,display_title,subtitle,card_color,sort_order,image_url,is_active')
      .order('sort_order').order('name');
    if (error) setNotice(error.message);
    else setCategories((data ?? []) as Category[]);
  };

  useEffect(() => { void reloadCategories(); }, [client]);
  useEffect(() => {
    if (!image) { setImagePreview(''); return; }
    const preview = URL.createObjectURL(image);
    setImagePreview(preview);
    return () => URL.revokeObjectURL(preview);
  }, [image]);

  useEffect(() => {
    if (!slugTouched) setSlug(slugify(name));
  }, [name, slugTouched]);

  const beginCreate = () => {
    setEditing(null); setIsNew(true); setName(''); setSlug(''); setTitle(''); setSubtitle('');
    setColor('#268FF0'); setOrder(String(Math.max(0, ...categories.map(item => item.sort_order)) + 1));
    setActive(true); setImage(null); setSlugTouched(false); setNotice('');
  };
  const beginEdit = (item: Category) => {
    setEditing(item); setIsNew(false); setName(item.name); setSlug(item.slug); setTitle(item.display_title ?? '');
    setSubtitle(item.subtitle ?? ''); setColor(item.card_color || '#268FF0'); setOrder(String(item.sort_order));
    setActive(item.is_active); setImage(null); setSlugTouched(true); setNotice('');
  };
  const closeEditor = () => { setEditing(null); setIsNew(false); setImage(null); setNotice(''); };

  const save = async () => {
    const cleanName = name.trim();
    const cleanSlug = slugify(slug);
    const cleanColor = color.trim();
    if (!cleanName || !cleanSlug) { setNotice('Enter a category name and URL slug.'); return; }
    if (!/^#[0-9a-f]{6}$/i.test(cleanColor)) { setNotice('Use a six digit hex color, such as #268FF0.'); return; }
    setBusy(true); setNotice('');
    try {
      const values = {
        name: cleanName,
        slug: cleanSlug,
        display_title: title.trim() || null,
        subtitle: subtitle.trim() || null,
        card_color: cleanColor.toUpperCase(),
        sort_order: Number.isFinite(Number(order)) ? Number(order) : 100,
        is_active: active,
      };
      let imageUrl = editing?.image_url ?? null;
      if (image) {
        const optimized = await optimizeImage(image);
        const path = `${crypto.randomUUID()}.webp`;
        const { error: uploadError } = await client.storage.from('category-images').upload(path, optimized, { contentType: 'image/webp', upsert: false });
        if (uploadError) throw uploadError;
        imageUrl = client.storage.from('category-images').getPublicUrl(path).data.publicUrl;
      }
      const payload = { ...values, image_url: imageUrl };
      const result = isNew
        ? await client.from('categories').insert(payload)
        : await client.from('categories').update(payload).eq('id', editing!.id);
      if (result.error) throw result.error;
      closeEditor();
      setNotice('Category saved.');
      await reloadCategories();
      await onSaved();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not save this category.');
    } finally { setBusy(false); }
  };

  const toggleActive = async (item: Category) => {
    setBusy(true); setNotice('');
    const { error } = await client.from('categories').update({ is_active: !item.is_active }).eq('id', item.id);
    if (error) setNotice(error.message);
    else { setNotice(item.is_active ? 'Category hidden from the app.' : 'Category is active in the app.'); await reloadCategories(); await onSaved(); }
    setBusy(false);
  };

  return <section className="queue category-admin">
    <div className="queuehead">
      <div><small>CONTENT SETTINGS</small><h2>Categories</h2><p className="category-help">Manage the artwork and appearance of the Knowledge Universe slider.</p></div>
      {!isNew && !editing && <button className="approve" onClick={beginCreate}>＋ Add category</button>}
    </div>
    {notice && <p className="notice category-notice">{notice}</p>}
    {(isNew || editing) && <div className="category-editor">
      <div className="category-editor-head"><h3>{isNew ? 'Add category' : `Edit ${editing?.name}`}</h3><button className="change" onClick={closeEditor}>Cancel</button></div>
      <div className="category-fields">
        <label>Category name<input value={name} onChange={event => setName(event.target.value)} placeholder="Science" maxLength={60}/></label>
        <label>URL slug<input value={slug} onChange={event => { setSlugTouched(true); setSlug(event.target.value); }} placeholder="science" maxLength={70}/></label>
        <label>Card title<input value={title} onChange={event => setTitle(event.target.value)} placeholder={name || 'Shown on the card'} maxLength={40}/></label>
        <label>Subtext<input value={subtitle} onChange={event => setSubtitle(event.target.value)} placeholder="SCIENCE & DISCOVERY" maxLength={48}/></label>
        <label>Background color<div className="category-color"><input type="color" value={/^#[0-9a-f]{6}$/i.test(color) ? color : '#268FF0'} onChange={event => setColor(event.target.value)}/><input value={color} onChange={event => setColor(event.target.value)} placeholder="#268FF0"/></div></label>
        <label>Slider position<input type="number" value={order} onChange={event => setOrder(event.target.value)} min="0" step="1"/></label>
      </div>
      <div className="category-art-row">
        {editing?.image_url && !image && <img className="category-preview" src={editing.image_url} alt={`${editing.name} artwork`}/>}
        {image && <img className="category-preview" src={imagePreview} alt="Selected category artwork"/>}
        <label className="upload">{image ? `✓ ${image.name}` : '＋ Choose category image'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event => setImage(event.target.files?.[0] ?? null)}/></label>
        <span className="optimize-option">PNG, JPEG, or WebP. Automatically optimized below 500 KB.</span>
        <label className="category-active"><input type="checkbox" checked={active} onChange={event => setActive(event.target.checked)}/> Show in app</label>
      </div>
      <button className="approve" disabled={busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save category'}</button>
    </div>}
    <div className="category-list">
      {[...categories].sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name)).map(item => <article className={`category-row${item.is_active ? '' : ' category-inactive'}`} key={item.id}>
        {item.image_url ? <img src={item.image_url} alt=""/> : <div className="category-no-image">✦</div>}
        <div className="category-row-copy"><strong>{item.display_title || item.name}</strong><span>{item.subtitle || item.slug}</span><small>Position {item.sort_order} · {item.card_color}</small></div>
        <span className={item.is_active ? 'state challenge-active' : 'state'}>{item.is_active ? 'Active' : 'Hidden'}</span>
        <div className="category-row-actions"><button className="change" disabled={busy} onClick={() => beginEdit(item)}>Edit</button><button className={item.is_active ? 'reject' : 'approve'} disabled={busy} onClick={() => void toggleActive(item)}>{item.is_active ? 'Hide' : 'Show'}</button></div>
      </article>)}
    </div>
  </section>;
}
