import { useCallback, useEffect, useState } from 'react';
import { createClient, Session } from '@supabase/supabase-js';
import { samplePosts } from '../../src/features/knowledge/samplePosts';
import { ChallengeQuestionManager } from './ChallengeQuestionManager';
import { TodayDiscoveryManager } from './TodayDiscoveryManager';
import { CategoryManager, type Category } from './CategoryManager';
import { CommunityReports } from './CommunityReports';

type Row={id:string;author_id:string;category_id:string;title:string;content:string;source_url:string|null;image_path:string|null;status:string;created_at:string;rejection_reason:string|null;is_featured:boolean;is_hero:boolean;discovery_order:number|null;author:{display_name:string|null}|null;category:{name:string}|null};
type Stats={pending:number;approved:number;rejected:number};
const url=import.meta.env.VITE_SUPABASE_URL as string|undefined;
const key=import.meta.env.VITE_SUPABASE_ANON_KEY as string|undefined;
const db=url&&key?createClient(url,key):null;

const MAX_POST_IMAGE_BYTES=500_000;

async function optimizePostImage(file:File){
  const bitmap=await createImageBitmap(file);
  const canvas=document.createElement('canvas');
  const context=canvas.getContext('2d');
  if(!context){bitmap.close();throw new Error('Could not optimize this image in your browser.');}
  try{
    // Reduce quality first, then dimensions if necessary, until the actual upload
    // payload is within the 500 KB limit.
    let longestSide=Math.min(1600,Math.max(bitmap.width,bitmap.height));
    while(true){
      const scale=Math.min(1,longestSide/Math.max(bitmap.width,bitmap.height));
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));
      canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      context.clearRect(0,0,canvas.width,canvas.height);
      context.drawImage(bitmap,0,0,canvas.width,canvas.height);
      for(const quality of [0.82,0.72,0.62,0.52,0.42,0.32]){
        const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('Could not compress this image.')),'image/webp',quality));
        if(blob.size<MAX_POST_IMAGE_BYTES){
          return new File([blob],file.name.replace(/\.[^.]+$/,'')+'.webp',{type:'image/webp',lastModified:Date.now()});
        }
      }
      if(longestSide<=240)break;
      longestSide=Math.max(240,Math.floor(longestSide*0.8));
    }
  }finally{bitmap.close();}
  throw new Error('Could not reduce this image below 500 KB. Choose a simpler or smaller image.');
}

export default function App(){
  const[showCreate,setShowCreate]=useState(false),[newTitle,setNewTitle]=useState(''),[newContent,setNewContent]=useState(''),[newSource,setNewSource]=useState(''),[newCategory,setNewCategory]=useState('');
  const[section,setSection]=useState<'posts'|'questions'|'categories'|'today'|'reports'>('posts');
  const[session,setSession]=useState<Session|null>(null),[isAdmin,setIsAdmin]=useState(false),[rows,setRows]=useState<Row[]>([]),[categories,setCategories]=useState<Category[]>([]),[stats,setStats]=useState<Stats>({pending:0,approved:0,rejected:0}),[heroColumnAvailable,setHeroColumnAvailable]=useState(true),[discoveryOrderAvailable,setDiscoveryOrderAvailable]=useState(true),[importedSamples,setImportedSamples]=useState<string[]>([]);
  const[orderDrafts,setOrderDrafts]=useState<Record<string,string>>({});
  const[filter,setFilter]=useState('pending'),[search,setSearch]=useState(''),[image,setImage]=useState<File|null>(null),[editImage,setEditImage]=useState<File|null>(null),[category,setCategory]=useState(''),[editingId,setEditingId]=useState<string|null>(null),[editTitle,setEditTitle]=useState(''),[editContent,setEditContent]=useState(''),[editSource,setEditSource]=useState(''),[editCategory,setEditCategory]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  useEffect(()=>{if(!db)return;void db.auth.getSession().then(({data})=>setSession(data.session));const{data}=db.auth.onAuthStateChange((_event,value)=>setSession(value));return()=>data.subscription.unsubscribe();},[]);
  useEffect(()=>{if(!db||!session){setIsAdmin(false);return;}void db.from('admin_users').select('user_id').eq('user_id',session.user.id).maybeSingle().then(({data})=>setIsAdmin(Boolean(data)));},[session]);
  const load=useCallback(async()=>{
    if(!db||!session||!isAdmin)return;
    if(filter==='samples'){
      const{data:sampleCategories}=await db.from('categories').select('id,name,slug,display_title,subtitle,card_color,sort_order,image_url,is_active').eq('is_active',true).order('sort_order').order('name');
      setCategories((sampleCategories??[]) as Category[]);
      setRows(samplePosts.map(post=>({id:post.id,author_id:session.user.id,category_id:'',title:post.title,content:post.content,source_url:post.source_url,image_path:null,status:'sample',created_at:post.created_at,rejection_reason:null,is_featured:false,is_hero:false,discovery_order:null,category:post.category,author:post.author})));
      return;
    }
    let queueRequest=db.from('knowledge_posts').select('id,author_id,category_id,title,content,source_url,image_path,status,created_at,rejection_reason,is_featured,is_hero,discovery_order,category:categories(name)').order('discovery_order',{ascending:true,nullsFirst:false}).order('created_at',{ascending:false});
    if(filter!=='all')queueRequest=queueRequest.eq('status',filter);
    const[initialQueue,cats,pending,approved,rejected]=await Promise.all([
      queueRequest.limit(1000),
      db.from('categories').select('id,name,slug,display_title,subtitle,card_color,sort_order,image_url,is_active').eq('is_active',true).order('sort_order').order('name'),
      db.from('knowledge_posts').select('*',{count:'exact',head:true}).eq('status','pending'),
      db.from('knowledge_posts').select('*',{count:'exact',head:true}).eq('status','approved'),
      db.from('knowledge_posts').select('*',{count:'exact',head:true}).eq('status','rejected')
    ]);
    let queue=initialQueue;
    if(queue.error?.message.toLowerCase().includes('discovery_order')){
      setDiscoveryOrderAvailable(false);
      let fallbackRequest=db.from('knowledge_posts').select('id,author_id,category_id,title,content,source_url,image_path,status,created_at,rejection_reason,is_featured,is_hero,category:categories(name)').order('created_at',{ascending:false});
      if(filter!=='all')fallbackRequest=fallbackRequest.eq('status',filter);
      queue=await fallbackRequest.limit(1000) as unknown as typeof queue;
    }else if(!queue.error)setDiscoveryOrderAvailable(true);
    if(queue.error?.message.toLowerCase().includes('is_hero')){
      setHeroColumnAvailable(false);
      let fallbackRequest=db.from('knowledge_posts').select('id,author_id,category_id,title,content,source_url,image_path,status,created_at,rejection_reason,is_featured,category:categories(name)').order('created_at',{ascending:false});
      if(filter!=='all')fallbackRequest=fallbackRequest.eq('status',filter);
      queue=await fallbackRequest.limit(1000) as unknown as typeof queue;
    }else if(!queue.error)setHeroColumnAvailable(true);
    if(queue.error){setMessage(queue.error.message);return;}
    const posts=(queue.data??[]) as unknown as Row[];
    const authorIds=[...new Set(posts.map(post=>post.author_id).filter(Boolean))];
    const authorsById=new Map<string,{display_name:string|null}>();
    if(authorIds.length){const{data:authors}=await db.from('profiles').select('id,display_name').in('id',authorIds);for(const author of authors??[])authorsById.set(author.id,{display_name:author.display_name});}
    setRows(posts.map(post=>({...post,is_hero:Boolean(post.is_hero),discovery_order:post.discovery_order??null,author:authorsById.get(post.author_id)??null})));
    setCategories((cats.data??[]) as Category[]);
    setStats({pending:pending.count??0,approved:approved.count??0,rejected:rejected.count??0});
  },[session,isAdmin,filter]);
  useEffect(()=>{void load();},[load]);
  const createPost=async()=>{if(!db||!session)return;const title=newTitle.trim(),content=newContent.trim();if(!title||title.length>80){setMessage('Title must be between 1 and 80 characters.');return;}if(!content||content.length>500){setMessage('Knowledge text must be between 1 and 500 characters.');return;}if(!newCategory){setMessage('Choose a category for this post.');return;}setBusy(true);setMessage('');try{const{error}=await db.from('knowledge_posts').insert({author_id:session.user.id,category_id:newCategory,title,content,source_url:newSource.trim()||null,status:'pending'});if(error)throw error;setNewTitle('');setNewContent('');setNewSource('');setNewCategory('');setShowCreate(false);setFilter('pending');setMessage('Post added to Pending. Add an image and approve it to publish.');await load();}catch(error){setMessage(error instanceof Error?error.message:'Could not add this post.');}finally{setBusy(false)}};
  const saveDiscoveryOrder=async(row:Row)=>{if(!db)return;const order=Number(orderDrafts[row.id]??row.discovery_order);if(!Number.isInteger(order)||order<1){setMessage('Enter a card position of 1 or higher.');return;}setBusy(true);setMessage('');try{const{error}=await db.from('knowledge_posts').update({discovery_order:order}).eq('id',row.id);if(error)throw error;setMessage(`Saved “${row.title}” at position ${order}.`);await load();}catch(error){setMessage(error instanceof Error?error.message:'Could not save this card position. Apply the manual discovery order migration in Supabase.');}finally{setBusy(false)}};
  const deletePost=async(row:Row)=>{if(!db||!window.confirm(`Delete “${row.title}”? This cannot be undone.`))return;setBusy(true);setMessage('');try{const{data,error}=await db.from('knowledge_posts').delete().eq('id',row.id).select('id').maybeSingle();if(error)throw error;if(!data)throw new Error('Post was not deleted. Apply the admin post deletion migration in Supabase, then try again.');let imageWarning='';if(row.image_path){const{error:imageError}=await db.storage.from('knowledge-images').remove([row.image_path]);if(imageError)imageWarning=' The post image could not be removed from storage.';}setMessage(`Post deleted.${imageWarning}`);await load();}catch(error){setMessage(error instanceof Error?error.message:'Could not delete this post.');}finally{setBusy(false)}};
  const importSample=async(row:Row)=>{if(!db||!session)return;setBusy(true);setMessage('');try{const slug=row.category?.name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');const matched=categories.find(item=>item.slug===slug)??categories.find(item=>item.slug==='general-knowledge');if(!matched)throw new Error('Add an active category before importing sample posts.');const{data:existing,error:lookupError}=await db.from('knowledge_posts').select('id').eq('author_id',session.user.id).eq('title',row.title).limit(1).maybeSingle();if(lookupError)throw lookupError;if(existing){setImportedSamples(old=>old.includes(row.id)?old:[...old,row.id]);setMessage('This sample is already in your posts.');return;}const{error}=await db.from('knowledge_posts').insert({author_id:session.user.id,category_id:matched.id,title:row.title,content:row.content,source_url:row.source_url,status:'pending'});if(error)throw error;setImportedSamples(old=>[...old,row.id]);setStats(old=>({...old,pending:old.pending+1}));setMessage('Sample added to Pending. Add an image and approve it to publish.');}catch(error){setMessage(error instanceof Error?error.message:'Could not add this sample.');}finally{setBusy(false)}};
  const toggleFeatured=async(row:Row)=>{if(!db||row.status!=='approved')return;setBusy(true);setMessage('');const{error}=await db.from('knowledge_posts').update({is_featured:!row.is_featured}).eq('id',row.id);if(error)setMessage(error.message);else{setMessage(row.is_featured?'Removed from featured discoveries.':'Added to featured discoveries.');await load();}setBusy(false);};
  const setHero=async(row:Row)=>{if(!db||row.status!=='approved')return;setBusy(true);setMessage('');const{error}=await db.rpc('set_knowledge_hero',{p_post_id:row.is_hero?null:row.id});if(error)setMessage(error.message);else{setMessage(row.is_hero?'Main discovery cleared.':'Main discovery updated.');await load();}setBusy(false);};
  const moderate=async(row:Row,action:'approved'|'rejected'|'changes_requested')=>{
    if(!db)return;setBusy(true);setMessage('');
    try{
      let path:string|null=null;
      if(action==='approved'){
        if(!image)throw new Error('Choose an image before approving.');
        const uploadImage=await optimizePostImage(image);
        if(uploadImage.size>MAX_POST_IMAGE_BYTES)throw new Error('Optimized image must be 500 KB or smaller.');
        path=`${row.id}/${crypto.randomUUID()}.webp`;
        const{error:uploadError}=await db.storage.from('knowledge-images').upload(path,uploadImage,{contentType:'image/webp',upsert:false});
        if(uploadError)throw uploadError;
      }
      const reason=action==='approved'?null:window.prompt(action==='rejected'?'Reason for rejection':'What should the author change?');
      if(action!=='approved'&&!reason)return;
      const{error}=await db.rpc('moderate_knowledge',{p_post_id:row.id,p_action:action,p_reason:reason,p_image_path:path,p_category_id:category||null});
      if(error)throw error;

      const{data:moderationPush,error:moderationPushError}=await db.functions.invoke('send-moderation-push',{body:{post_id:row.id}});
      let newPostPush:{delivered?:number;attempted?:number;failed?:number}|null=null;
      let newPostPushError:Error|null=null;
      if(action==='approved'){
        const result=await db.functions.invoke('send-new-post-push',{body:{post_id:row.id}});
        newPostPush=result.data;
        newPostPushError=result.error;
      }
      const errors=[moderationPushError?.message,newPostPushError?.message].filter(Boolean);
      if(errors.length)setMessage(`Moderation saved. Push delivery needs attention: ${errors.join('; ')}`);
      else if(action==='approved')setMessage(`Post published. ${newPostPush?.delivered??0} new-post notification(s) accepted by Expo; ${newPostPush?.attempted??0} device(s) attempted.`);
      else if(moderationPush?.delivered===0)setMessage(`Moderation saved. No push was delivered (${moderationPush.attempted??0} active device tokens).`);
      else setMessage('Moderation saved and author notification sent.');
      setImage(null);await load();
    }catch(error){setMessage(error instanceof Error?error.message:'Could not save moderation.');}
    finally{setBusy(false)}
  };
  const beginEdit=(row:Row)=>{setEditingId(row.id);setEditTitle(row.title);setEditContent(row.content);setEditSource(row.source_url??'');setEditCategory(row.category_id);setEditImage(null);setMessage('');};
  const saveEdit=async(row:Row)=>{if(!db)return;const title=editTitle.trim(),content=editContent.trim();if(!title||title.length>80){setMessage('Title must be between 1 and 80 characters.');return;}if(!content||content.length>500){setMessage('Knowledge text must be between 1 and 500 characters.');return;}setBusy(true);setMessage('');try{const updates:{title:string;content:string;source_url:string|null;category_id:string;image_path?:string}={title,content,source_url:editSource.trim()||null,category_id:editCategory||row.category_id};if(editImage){const uploadImage=await optimizePostImage(editImage);if(uploadImage.size>=MAX_POST_IMAGE_BYTES)throw new Error('Optimized image must be under 500 KB.');const imagePath=`${row.id}/${crypto.randomUUID()}.webp`;const{error:uploadError}=await db.storage.from('knowledge-images').upload(imagePath,uploadImage,{contentType:'image/webp',upsert:false});if(uploadError)throw uploadError;updates.image_path=imagePath;}const{error}=await db.from('knowledge_posts').update(updates).eq('id',row.id);if(error)throw error;setEditingId(null);setEditImage(null);setMessage('Post updated.');await load();}catch(error){setMessage(error instanceof Error?error.message:'Could not update this post.');}finally{setBusy(false)}};
  if(!url||!key)return <main className="center"><section className="panel"><h1>Explio admin</h1><p>Add the VITE Supabase URL and anon key to the admin environment settings.</p></section></main>;
  if(!session)return <main className="center"><section className="panel login"><div className="brand">✦ Explio</div><h1>Welcome, admin</h1><p>Sign in with an account assigned in <code>admin_users</code>.</p><form onSubmit={async event=>{event.preventDefault();const form=new FormData(event.currentTarget);const{error}=await db!.auth.signInWithPassword({email:String(form.get('email')),password:String(form.get('password'))});setMessage(error?.message??'');}}><input name="email" type="email" placeholder="Admin email" required/><input name="password" type="password" placeholder="Password" required/><button>Sign in</button></form>{message&&<p>{message}</p>}</section></main>;
  if(!isAdmin)return <main className="center"><section className="panel"><div className="brand">✦ Explio</div><h1>Admin access needed</h1><p>This account has not been assigned in <code>admin_users</code>.</p><button className="quiet" onClick={()=>void db!.auth.signOut()}>Sign out</button></section></main>;
  const visible=rows.filter(row=>`${row.title} ${row.content} ${row.author?.display_name??''}`.toLowerCase().includes(search.toLowerCase()));
  return <main className="admin-app"><header><div className="brand">✦ Explio <span>STUDIO</span></div><button className="quiet" onClick={()=>void db!.auth.signOut()}>Sign out</button></header><div className="admin-layout"><aside className="admin-sidebar"><small>WORKSPACE</small><button className={section==='posts'?'side-link active':'side-link'} onClick={()=>setSection('posts')}><span>▤</span>Knowledge posts</button><button className={section==='reports'?'side-link active':'side-link'} onClick={()=>setSection('reports')}><span>?</span>Community reports</button><button className={section==='categories'?'side-link active':'side-link'} onClick={()=>setSection('categories')}><span>◈</span>Categories</button><button className={section==='questions'?'side-link active':'side-link'} onClick={()=>setSection('questions')}><span>✦</span>Challenge questions</button><button className={section==='today'?'side-link active':'side-link'} onClick={()=>setSection('today')}><span>D</span>Today's Discovery</button><div className="sidebar-hint"><b>Daily challenge</b><p>Manage the questions and answers used in upcoming daily sets.</p></div></aside><div className="admin-main">{section==='reports'?<CommunityReports client={db!}/>:section==='today'?<div className="wrap"><TodayDiscoveryManager client={db!}/></div>:section==='questions'?<ChallengeQuestionManager client={db!} categories={categories}/>:section==='categories'?<div className="wrap"><div className="welcome"><div><small>CONTENT SETTINGS</small><h1>Category studio</h1><p>Manage slider categories, artwork, colors, titles, and order.</p></div></div><CategoryManager client={db!} onSaved={load}/></div>:<div className="wrap"><div className="welcome"><div><small>COMMUNITY CARE</small><h1>Good work starts here.</h1><p>Review submissions and help the best ideas reach every Explio.</p></div><div className="spark">✦</div></div>
    <div className="summary"><Metric label="Pending review" count={stats.pending} icon="◷"/><Metric label="Approved" count={stats.approved} icon="✦"/><Metric label="Rejected" count={stats.rejected} icon="↗"/></div>
    <section className="queue"><div className="queuehead"><div><small>MODERATION</small><h2>Knowledge queue</h2></div><input className="search" placeholder="Search submissions" value={search} onChange={event=>setSearch(event.target.value)}/></div><div className="review"><button className="approve" disabled={busy} onClick={()=>setShowCreate(value=>!value)}>{showCreate?'Close form':'Add new post'}</button></div>{showCreate&&<div className="edit-post"><h4>New knowledge post</h4><input value={newTitle} maxLength={80} placeholder="Title (up to 80 characters)" onChange={event=>setNewTitle(event.target.value)}/><textarea value={newContent} maxLength={500} placeholder="Knowledge (up to 500 characters)" onChange={event=>setNewContent(event.target.value)}/><input value={newSource} type="url" placeholder="Source URL (optional)" onChange={event=>setNewSource(event.target.value)}/><select value={newCategory} onChange={event=>setNewCategory(event.target.value)}><option value="">Choose a category</option>{categories.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select><div className="review"><button className="approve" disabled={busy} onClick={()=>void createPost()}>{busy?'Adding…':'Add to review queue'}</button><button className="change" disabled={busy} onClick={()=>setShowCreate(false)}>Cancel</button></div></div>}<nav>{['pending','approved','rejected','all','samples'].map(status=><button key={status} className={filter===status?'tab selected':'tab'} onClick={()=>setFilter(status)}>{status==='all'?'All posts':status==='samples'?'Sample library':status[0].toUpperCase()+status.slice(1)}</button>)}</nav>
      {message&&<p className="notice">{message}</p>}{!heroColumnAvailable&&<p className="notice">Post management is available. Apply the featured discoveries migration in Supabase to enable the main discovery selector.</p>}{!discoveryOrderAvailable&&<p className="notice">Apply the manual discovery order migration in Supabase to arrange home page cards.</p>}{filter==='samples'&&<p className="notice">These examples are local sample content. Add one to Pending to publish and manage it like any other post.</p>}{visible.map(row=><article className="submission" key={row.id}><div className="subheading"><div><span className="pill">{row.category?.name??'Uncategorized'}</span><span className="date">{new Date(row.created_at).toLocaleDateString()}</span>{row.is_featured&&<span className="featured-pill">✦ Featured</span>}{row.is_hero&&<span className="hero-pill">Main discovery</span>}</div><span className="state">{filter==='samples'?'sample':row.status}</span></div><h3>{row.title}</h3><p>{row.content}</p><div className="byline">Shared by {row.author?.display_name??'Explio community'}{row.source_url&&<> · <a href={row.source_url} target="_blank" rel="noreferrer">Source ↗</a></>}</div>{editingId===row.id&&<div className="edit-post"><h4>Edit post</h4>{row.image_path&&<img className="edit-image-preview" src={db!.storage.from('knowledge-images').getPublicUrl(row.image_path).data.publicUrl} alt="Current post"/>}<label className="upload">{editImage?'✓ '+editImage.name:'＋ Replace post image'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event=>setEditImage(event.target.files?.[0]??null)}/></label><span className="optimize-option">Replacement image is optimized to under 500 KB automatically.</span><input value={editTitle} maxLength={80} placeholder="Title (up to 80 characters)" onChange={event=>setEditTitle(event.target.value)}/><textarea value={editContent} maxLength={500} placeholder="Knowledge (up to 500 characters)" onChange={event=>setEditContent(event.target.value)}/><input value={editSource} type="url" placeholder="Source URL (optional)" onChange={event=>setEditSource(event.target.value)}/><select value={editCategory} onChange={event=>setEditCategory(event.target.value)}><option value="">Keep current category</option>{categories.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select><div className="review"><button className="approve" disabled={busy} onClick={()=>void saveEdit(row)}>{busy?'Saving…':'Save changes'}</button><button className="change" disabled={busy} onClick={()=>{setEditingId(null);setEditImage(null)}}>Cancel</button></div></div>}{row.rejection_reason&&<blockquote>{row.rejection_reason}</blockquote>}{filter==='samples'?<div className="review"><button className="approve" disabled={busy||importedSamples.includes(row.id)} onClick={()=>void importSample(row)}>{importedSamples.includes(row.id)?'Added to Pending':'Add sample to review queue'}</button></div>:<><div className="review"><button className="change" disabled={busy} onClick={()=>editingId===row.id?setEditingId(null):beginEdit(row)}>{editingId===row.id?'Close editor':'Edit post'}</button><button className="delete-post" disabled={busy} onClick={()=>void deletePost(row)}>Delete post</button>{row.status==='pending'&&<><label className="upload">{image?'✓ '+image.name:'＋ Add approved image'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={event=>setImage(event.target.files?.[0]??null)}/></label><span className="optimize-option">Images are automatically optimized to under 500 KB.</span><select value={category} onChange={event=>setCategory(event.target.value)}><option value="">Keep category</option>{categories.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select><button className="approve" disabled={busy} onClick={()=>void moderate(row,'approved')}>{busy?'Optimizing & publishing…':'Approve & publish'}</button><button className="change" disabled={busy} onClick={()=>void moderate(row,'changes_requested')}>Request changes</button><button className="reject" disabled={busy} onClick={()=>void moderate(row,'rejected')}>Reject</button></>}</div>{row.status==='approved'&&<div className="review"><button className={row.is_featured?'change':'approve'} disabled={busy} onClick={()=>void toggleFeatured(row)}>{row.is_featured?'Remove featured tag':'Feature in Amazing Things'}</button>{heroColumnAvailable&&<button className={row.is_hero?'change':'approve'} disabled={busy} onClick={()=>void setHero(row)}>{row.is_hero?'Clear main discovery':'Set as main discovery'}</button>}{discoveryOrderAvailable&&<div className="discovery-order-control"><label>Card position<input type="number" min="1" value={orderDrafts[row.id]??row.discovery_order??''} onChange={event=>setOrderDrafts(old=>({...old,[row.id]:event.target.value}))}/></label><button className="change" disabled={busy} onClick={()=>void saveDiscoveryOrder(row)}>Save position</button></div>}</div>}</>}</article>)}{visible.length===0&&<div className="empty">{filter==='pending'?'All caught up! No pending ideas right now.':'Nothing to show here yet.'}</div>}
    </section>
  </div>}</div></div></main>;
}
function Metric({label,count,icon}:{label:string;count:number;icon:string}){return <div className="metric"><span>{icon}</span><div><strong>{count}</strong><small>{label}</small></div></div>}
