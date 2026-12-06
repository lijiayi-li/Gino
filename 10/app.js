import { PROFILE, PROJECTS, ASSETS } from './data.js?v=1206-america-width';

const main = document.querySelector('#main');
const header = document.querySelector('#siteHeader');
const dots = document.querySelector('#sectionDots');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const carousels = new Set();
const visibleVideos = new Set();
const cleanups = [];
const savedScroll = new Map();
let activeRoute = '';
let routeToken = 0;
let lightboxSources = [];
let lightboxIndex = 0;
const projectById = new Map(PROJECTS.map(p => [p.id, p]));
if (!reduceMotion.matches) document.documentElement.classList.add('js-motion');

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function link(href, cls, text) {
  const n = el('a', cls, text); n.href = href; return n;
}
function makeImage(src, { eager = false, sizes = '(max-width: 640px) 90vw, 50vw', alt = '', defer = false } = {}) {
  const img = el('img');
  const asset = ASSETS[src];
  if (!src || !asset) throw new Error('图片映射缺失: ' + src);
  img.alt = alt;
  img.width = asset.width; img.height = asset.height;
  img.loading = eager ? 'eager' : 'lazy';
  img.decoding = 'async'; img.sizes = sizes;
  img.dataset.source = src;
  img.dataset.original = asset.original;
  img.addEventListener('load', () => img.classList.add('loaded'), { once: true });
  if (defer) { img.dataset.src = src; img.dataset.srcset = asset.srcset; }
  else { img.srcset = asset.srcset; img.src = src; }
  if (eager) img.fetchPriority = 'high';
  return img;
}
function activateImage(img) {
  if (!img?.dataset.src) return;
  img.srcset = img.dataset.srcset;
  img.src = img.dataset.src;
  delete img.dataset.src;
}
function shuffled(values) {
  const arr = [...values];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function resumeCoverVideo(video) {
  if (video.ended && video._scheduleReplay) video._scheduleReplay();
  else video.play().catch(() => { /* Poster remains visible if autoplay is blocked. */ });
}
function observeMotion(root) {
  const reveal = new IntersectionObserver(entries => {
    entries.forEach(({ target, isIntersecting }) => {
      if (isIntersecting) { target.classList.add('visible'); reveal.unobserve(target); }
    });
  }, { threshold: .02, rootMargin: '0px 0px -20px 0px' });
  root.querySelectorAll('.reveal').forEach(n => reveal.observe(n));
  const visibility = new IntersectionObserver(entries => {
    entries.forEach(({ target, isIntersecting }) => {
      target.classList.toggle('motion-paused', !isIntersecting);
      const state = target._carousel;
      if (state) {
        state.visible = isIntersecting;
        if (isIntersecting) {
          activateImage(state.slides[state.index]);
          activateImage(state.slides[(state.index + 1) % state.slides.length]);
          state.nextAt = performance.now() + state.interval;
        }
      }
      if (target.tagName === 'VIDEO') {
        if (isIntersecting && !reduceMotion.matches) {
          visibleVideos.add(target);
          if (target.dataset.src) { target.src = target.dataset.src; delete target.dataset.src; }
          resumeCoverVideo(target);
        } else { target.pause(); visibleVideos.delete(target); }
      }
    });
  }, { threshold: .08 });
  root.querySelectorAll('.carousel, .cover-video, .pan-cover, .scroll-cover').forEach(n => visibility.observe(n));
  cleanups.push(() => { reveal.disconnect(); visibility.disconnect(); });
}
function createCarousel(items, { cover = false, controls = true, label = '图片轮播', eager = false, ratio = null, interval = 4000 } = {}) {
  const wrap = el('div', 'carousel');
  wrap.setAttribute('aria-label', label);
  wrap.setAttribute('aria-roledescription', '轮播');
  const stage = el('div', 'carousel-stage');
  const maxRatio = Math.max(...items.map(s => ASSETS[s].height / ASSETS[s].width));
  stage.style.setProperty('--ratio', ratio || `${1 / maxRatio}`);
  const slides = items.map((src, i) => {
    const img = makeImage(src, {
      defer: i > 0, eager: eager && i === 0,
      sizes: cover ? '100vw' : '(max-width: 640px) 90vw, 80vw',
      alt: label + ' · ' + (i + 1)
    });
    img.className = 'carousel-slide' + (i === 0 ? ' active' : '');
    img.setAttribute('aria-hidden', String(i !== 0));
    if (!cover) img.addEventListener('click', () => openLightbox(items, i));
    stage.append(img); return img;
  });
  wrap.append(stage);
  const count = el('span', 'carousel-count', `1 / ${items.length}`);
  const state = { wrap, slides, count, index: 0, visible: false, paused: false, nextAt: 0, interval };
  wrap._carousel = state;
  if (controls) {
    const nav = el('div', 'carousel-controls');
    const previous = el('button', '', '←'); previous.type = 'button'; previous.ariaLabel = '上一张';
    const next = el('button', '', '→'); next.type = 'button'; next.ariaLabel = '下一张';
    const pause = el('button', 'pause', '暂停'); pause.type = 'button'; pause.ariaLabel = '暂停自动轮播';
    previous.onclick = () => moveCarousel(state, -1);
    next.onclick = () => moveCarousel(state, 1);
    pause.onclick = () => {
      state.paused = !state.paused;
      pause.textContent = state.paused ? '播放' : '暂停';
      pause.ariaLabel = state.paused ? '播放自动轮播' : '暂停自动轮播';
    };
    nav.append(previous, count, next, pause); wrap.append(nav);
  }
  carousels.add(state); return wrap;
}
async function moveCarousel(state, direction) {
  const nextIndex = (state.index + direction + state.slides.length) % state.slides.length;
  const next = state.slides[nextIndex]; activateImage(next);
  try { await next.decode(); } catch { return; }
  if (!state.wrap.isConnected) return;
  state.slides[state.index].classList.remove('active');
  state.slides[state.index].setAttribute('aria-hidden', 'true');
  next.classList.add('active'); next.setAttribute('aria-hidden', 'false');
  state.index = nextIndex; state.count.textContent = `${nextIndex + 1} / ${state.slides.length}`;
  state.nextAt = performance.now() + state.interval;
  activateImage(state.slides[(nextIndex + 1) % state.slides.length]);
}
setInterval(() => {
  if (document.hidden || reduceMotion.matches) return;
  const now = performance.now();
  carousels.forEach(s => {
    if (s.visible && !s.paused && now > s.nextAt) {
      s.nextAt = now + s.interval; void moveCarousel(s, 1);
    }
  });
}, 250);
function createCover(project, { fullScreen = false, eager = false, preview = false } = {}) {
  const wrap = el('div', fullScreen ? 'teaser-cover' : 'project-cover');
  wrap.dataset.coverType = project.cover_type;
  wrap.dataset.projectId = project.id;
  if (project.cover_type === 'video') {
    const video = el('video', 'cover-video');
    video.dataset.src = project.cover; video.preload = 'none';
    video.muted = true; video.defaultMuted = true; video.loop = !project.cover_end_hold; video.playsInline = true;
    video.setAttribute('muted', ''); video.setAttribute('playsinline', '');
    if (project.poster) video.poster = project.poster;
    if (reduceMotion.matches) { video.controls = true; video.src = project.cover; }
    if (project.cover_end_hold) {
      let replayTimer = null;
      video._scheduleReplay = () => {
        if (replayTimer !== null || document.hidden || !visibleVideos.has(video) || reduceMotion.matches) return;
        replayTimer = setTimeout(() => {
          replayTimer = null;
          if (document.hidden || !visibleVideos.has(video) || reduceMotion.matches || !video.ended) return;
          video.currentTime = 0;
          resumeCoverVideo(video);
        }, project.cover_end_hold);
      };
      video.addEventListener('ended', video._scheduleReplay);
      cleanups.push(() => clearTimeout(replayTimer));
    }
    wrap.append(video);
  } else if (project.cover_type === 'carousel') {
    const items = project.cover_random_count ? shuffled(project.cover).slice(0, project.cover_random_count) : project.cover;
    wrap.append(createCarousel(items, { cover: fullScreen, controls: false, eager, label: project.title_zh, interval: project.cover_interval }));
  } else if (project.cover_type === 'pan') {
    const src = shuffled(project.cover)[0];
    const pan = el('div', 'pan-cover');
    pan.append(makeImage(src, { eager, sizes: '100vw', alt: project.title_zh }));
    wrap.append(pan);
  } else if (project.cover_type === 'scroll') {
    const scroll = el('div', 'scroll-cover'); const track = el('div', 'scroll-track');
    const src = !preview && project.cover_original ? project.cover_original : project.cover;
    const sizes = preview ? '440px' : ASSETS[src].width + 'px';
    for (let i = 0; i < 2; i++) track.append(makeImage(src, { eager, sizes }));
    scroll.append(track); wrap.append(scroll);
  } else {
    const img = makeImage(project.cover, { eager, sizes: '100vw', alt: project.title_zh });
    img.className = 'cover-img'; wrap.append(img);
  }
  return wrap;
}
const floatScripts = new Map();
function loadFloatScript(src) {
  if (!floatScripts.has(src)) {
    floatScripts.set(src, new Promise((resolve, reject) => {
      const script = el('script'); script.src = src;
      script.onload = resolve;
      script.onerror = () => { floatScripts.delete(src); script.remove(); reject(new Error(`无法加载 ${src}`)); };
      document.head.append(script);
    }));
  }
  return floatScripts.get(src);
}
async function loadFloatRuntime() {
  if (!window.mountFloatCover) {
    await Promise.all([
      loadFloatScript('assets/float-demo/matter.min.js'),
      loadFloatScript('assets/float-demo/manifest.js'),
    ]);
    await loadFloatScript('float-demo.js?v=1205-chali-2');
  }
  return window.mountFloatCover;
}
function createFloatCover(project, section) {
  const cover = el('div', 'teaser-cover');
  cover.dataset.coverType = 'float';
  const background = el('img', 'cover-img');
  background.alt = ''; background.loading = 'lazy'; background.decoding = 'async'; background.src = project.home_cover;
  const canvas = el('canvas', 'float-cover-canvas');
  canvas.setAttribute('aria-label', '九个漂浮贴纸。鼠标可拖动，触屏长按后拖动，滚动页面可搅动水流。');
  canvas.hidden = true;
  cover.append(background, canvas);
  let disposed = false, loading = false, unmount;
  const observer = new IntersectionObserver(async ([entry]) => {
    if (disposed || !entry.isIntersecting || loading) return;
    loading = true;
    try {
      const mount = await loadFloatRuntime();
      if (disposed) return;
      canvas.hidden = false;
      unmount = mount({ hero: section, canvas });
      observer.disconnect();
    } catch (error) {
      if (disposed) return;
      canvas.hidden = true;
      loading = false;
      console.warn('漂浮互动暂不可用，保留静态封面。', error);
    }
  }, { threshold: .01 });
  observer.observe(section);
  cleanups.push(() => { disposed = true; observer.disconnect(); unmount?.(); });
  return cover;
}
function renderHome() {
  const home = el('div', 'home');
  const featuredOrder = ['chali', 'america', 'tea', 'room', 'grow'];
  const selected = [...featuredOrder.map(id => projectById.get(id)),
    ...PROJECTS.filter(p => p.featured && !featuredOrder.includes(p.id))];
  selected.forEach((p, i) => {
    const interactive = Boolean(p.home_cover);
    const titleText = p.home_title || p.title_zh;
    const section = el('section', interactive ? 'teaser teaser-float' : 'teaser'); section.id = 'selected-' + p.id;
    section.setAttribute('aria-label', p.title_zh);
    section.append(interactive ? createFloatCover(p, section) : createCover(p, { fullScreen: true, eager: i === 1 }));
    const copy = el('div', 'teaser-copy');
    const title = el(i === 0 ? 'h1' : 'h2', 'teaser-title' + (titleText.length > 8 ? ' long' : ''), titleText);
    const detail = link('#project/' + p.id, 'detail-button', '查看详情');
    copy.append(el('p', 'teaser-en', p.title_en), title, detail);
    section.append(copy); home.append(section);
    const dot = el('button', 'section-dot'); dot.ariaLabel = '前往 ' + p.title_zh;
    dot.onclick = () => section.scrollIntoView({ behavior: reduceMotion.matches ? 'instant' : 'smooth' });
    dots.append(dot);
  });
  const next = el('nav', 'home-end');
  next.setAttribute('aria-label', '首页底部导航');
  next.append(link('#work', '', '更多项目'), link('#about', '', '关于作者'));
  home.append(next);
  main.append(home); dots.hidden = false;
  const sections = [...home.querySelectorAll('.teaser')];
  const update = () => {
    const mid = innerHeight / 2;
    let active = sections.findIndex(s => { const r = s.getBoundingClientRect(); return r.top <= mid && r.bottom > mid; });
    sections.forEach((s, i) => s.classList.toggle('is-active', i === active));
    dots.querySelectorAll('button').forEach((d, i) => { d.classList.toggle('active', i === active); d.setAttribute('aria-current', String(i === active)); });
    header.classList.toggle('on-cover', sections.some(s => { const r = s.getBoundingClientRect(); return r.top < 65 && r.bottom > 65; }));
  };
  let scheduled = false;
  const onScroll = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(() => { scheduled = false; update(); }); } };
  addEventListener('scroll', onScroll, { passive: true }); addEventListener('resize', onScroll);
  cleanups.push(() => { removeEventListener('scroll', onScroll); removeEventListener('resize', onScroll); });
  update(); observeMotion(home);
}
const workLogos = new Set([
  'chali', 'america', 'poorthings', 'room', 'dreamgarden', 'tea', 'wetleg', 'sailing',
  'solitude', 'bar', 'ohcrap', 'aday', 'circus', 'jiaoyulu', 'sketches',
]);
function enableWorkDrag(tile, grid) {
  let position = { x: 0, y: 0 };
  let gesture;
  let dragged = false;

  tile.addEventListener('dragstart', event => event.preventDefault());
  tile.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || gesture) return;
    dragged = false;
    const bounds = tile.getBoundingClientRect();
    const area = grid.getBoundingClientRect();
    gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY, origin: position,
      minX: Math.min(0, area.left - bounds.left), maxX: Math.max(0, area.right - bounds.right),
      minY: Math.min(0, area.top - bounds.top), maxY: Math.max(0, area.bottom - bounds.bottom),
    };
    tile.setPointerCapture(event.pointerId);
  });
  tile.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    const dx = event.clientX - gesture.x;
    const dy = event.clientY - gesture.y;
    if (!dragged && Math.hypot(dx, dy) < 7) return;
    dragged = true;
    tile.classList.add('dragging');
    position = {
      x: gesture.origin.x + Math.max(gesture.minX, Math.min(gesture.maxX, dx)),
      y: gesture.origin.y + Math.max(gesture.minY, Math.min(gesture.maxY, dy)),
    };
    tile.style.setProperty('--drag-x', position.x + 'px');
    tile.style.setProperty('--drag-y', position.y + 'px');
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    tile.addEventListener(type, event => {
      if (gesture?.id !== event.pointerId) return;
      gesture = null;
      tile.classList.remove('dragging');
    });
  }
  tile.addEventListener('click', event => {
    if (dragged && event.detail !== 0) {
      event.preventDefault();
      dragged = false;
    }
  });
}
function renderWork() {
  const page = el('section', 'work-page');
  const search = el('input', 'work-search'); search.type = 'search'; search.placeholder = '查找作品 / Search work'; search.ariaLabel = '搜索全部作品';
  const list = el('ul', 'work-grid');
  const empty = el('p', 'work-empty', '没有匹配的项目。'); empty.hidden = true;
  PROJECTS.forEach(p => {
    const li = el('li', 'work-item'); li.dataset.projectId = p.id;
    const a = link('#project/' + p.id, '', ''); a.ariaLabel = p.title_zh;
    const src = p.thumb || p.poster;
    if (workLogos.has(p.id)) {
      const logo = el('img', 'work-image');
      Object.assign(logo, { src: `assets/work-logos/${p.id === "dreamgarden" ? "dreamgarden-tight" : p.id}.png`, width: 384, height: 384, alt: '', loading: 'lazy', decoding: 'async' });
      a.append(logo);
    } else if (p.id === 'grow' || (src && (p.cover_type === 'pan' || p.cover_type === 'scroll'))) {
      const preview = el('div', 'work-motion-preview');
      preview.append(createCover(p, { fullScreen: true, preview: true })); a.append(preview);
    } else if (src) { const img = makeImage(src, { sizes: '(max-width: 640px) 42vw, 180px', alt: p.title_zh }); img.className = 'work-image'; a.append(img); }
    else {
      const video = el('video', 'work-image'); video.src = p.cover; video.preload = 'metadata'; video.muted = true; video.playsInline = true; a.append(video);
    }
    const title = el('h2', 'work-title');
    if (p.id === 'america') {
      const lineBreak = p.title_zh.indexOf('美洲');
      title.append(p.title_zh.slice(0, lineBreak), el('br'), p.title_zh.slice(lineBreak));
    } else {
      title.textContent = p.title_zh;
    }
    a.append(title);
    enableWorkDrag(a, list);
    li.append(a); list.append(li);
  });
  search.oninput = () => {
    const q = search.value.trim().toLocaleLowerCase(); let matches = 0;
    list.querySelectorAll('.work-item').forEach(li => {
      const p = projectById.get(li.dataset.projectId);
      li.hidden = !`${p.title_zh} ${p.title_en} ${p.year}`.toLocaleLowerCase().includes(q);
      if (!li.hidden) matches++;
    }); empty.hidden = matches > 0;
  };
  page.append(search, list, empty); main.append(page); observeMotion(page);
}
function figure(src, sources, { eager = false, sizes } = {}) {
  const f = el('figure', 'art-figure reveal');
  if (ASSETS[src].width < 800) f.classList.add('low-res');
  const img = makeImage(src, { eager, sizes, alt: ASSETS[src].original });
  img.addEventListener('click', () => openLightbox(sources, sources.indexOf(src)));
  f.append(img); return f;
}
function renderProject(p) {
  const article = el('article', 'project-page'); article.dataset.projectId = p.id;
  let cover;
  if (p.home_cover) {
    cover = el('div', 'project-cover project-cover-float');
    cover.append(createFloatCover(p, cover));
  } else {
    cover = createCover(p, { eager: true });
  }
  article.append(cover);
  const back = link('#work', 'project-back on-cover', '← 全部作品'); article.append(back);
  const intro = el('header', 'project-intro');
  intro.append(el('h1', 'project-title', p.title_zh), el('p', 'project-meta', [p.title_en, p.year].filter(Boolean).join(' · ')));
  if (p.project_note) intro.append(el('p', 'project-note', p.project_note));
  article.append(intro);
  let imageNumber = 0;
  p.blocks.forEach((b, i) => {
    let section;
    if (b.type === 'text') {
      section = el('section', 'text-section'); const text = el('div', 'text-inner reveal');
      if (b.heading) text.append(el('h2', 'text-heading' + (b.heading.length > 55 ? ' long' : ''), b.heading));
      b.content.split(/\n\n+/).filter(Boolean).forEach(t => text.append(el('p', '', t)));
      section.append(text);
    } else if (b.type === 'images') {
      section = el('section', 'image-section ' + b.layout); const grid = el('div', 'scatter-grid');
      const sizes = '(max-width: 640px) 90vw, 50vw';
      if (b.layout === 'scattered' && b.items.length > 1) {
        grid.classList.add('paired-grid');
        let staggerRight = true;
        for (let index = 0; index < b.items.length;) {
          const first = b.items[index++];
          const second = b.items[index];
          const firstAsset = ASSETS[first];
          const firstRatio = firstAsset.width / firstAsset.height;
          const next = ASSETS[second];
          const nextRatio = next && next.width / next.height;
          // Pair adjacent frames so the source order stays intact.
          const similar = next && Math.max(firstRatio, nextRatio) <= 1.25 * Math.min(firstRatio, nextRatio);
          if (similar) {
            const left = figure(first, b.items, { sizes });
            const right = figure(second, b.items, { sizes });
            (staggerRight ? right : left).classList.add('staggered');
            grid.append(left, right);
            staggerRight = !staggerRight;
            index++;
          } else {
            const single = figure(first, b.items, { sizes: '90vw' });
            single.classList.add('gallery-solo');
            grid.append(single);
          }
        }
      } else {
        b.items.forEach(src => grid.append(figure(src, b.items, { sizes: b.layout === 'text-width' ? '(max-width: 620px) calc(100vw - 50px), 570px' : b.layout === 'full' || b.items.length === 1 ? '90vw' : sizes })));
      }
      imageNumber += b.items.length;
      section.append(grid);
    } else if (b.type === 'carousel') {
      section = el('section', 'carousel-section reveal'); section.append(createCarousel(b.items, { label: p.title_zh + '图片组', controls: true })); imageNumber += b.items.length;
    } else if (b.type === 'carousel-group') {
      section = el('section', 'carousel-group');
      b.groups.forEach((g, index) => { section.append(createCarousel(g.items, { label: '茶包系列 ' + (index + 1), controls: true, ratio: '2214 / 2362' })); imageNumber += g.items.length; });
    } else if (b.type === 'video') {
      section = el('section', 'video-section reveal'); const video = el('video');
      video.src = b.src; video.controls = true; video.playsInline = true; video.preload = 'none';
      if (p.detail_poster) video.poster = p.detail_poster;
      section.append(video);
    } else { throw new Error('未识别的内容区块: ' + b.type); }
    section.dataset.blockIndex = i; section.dataset.blockType = b.type; article.append(section);
  });
  article.dataset.imageCount = imageNumber;
  const position = PROJECTS.indexOf(p); const next = PROJECTS[(position + 1) % PROJECTS.length];
  const end = el('nav', 'project-end'); end.ariaLabel = '更多作品';
  end.append(link('#work', '', '← 全部作品'), link('#project/' + next.id, '', next.title_zh + ' →')); article.append(end);
  main.append(article); observeMotion(article);
  const update = () => header.classList.toggle('on-cover', cover.getBoundingClientRect().bottom > 65);
  addEventListener('scroll', update, { passive: true }); cleanups.push(() => removeEventListener('scroll', update)); update();
}
function renderInfo(route) {
  const page = el('section', 'info-page');
  if (route === 'about') {
    page.classList.add('about-page');
    const grid = el('div', 'about-grid');
    const portrait = el('img', 'about-portrait');
    Object.assign(portrait, { src: 'assets/about-portrait-v2.jpg', alt: '顾金昊的个人照片', width: 796, height: 1062 });

    const bio = el('div', 'about-bio');
    const title = el('h1');
    title.append(el('span', '', 'About me'), el('span', '', '顾金昊'));
    bio.append(
      title,
      el('p', '', '华东师范大学设计学硕士在读，视觉传达与多媒体设计方向，本科毕业于华东师范大学视觉传达设计专业（插画设计方向）。关注视觉叙事与多元媒介表达，涉及品牌形象、活动视觉、文创及 IP 周边、包装设计与插画等领域，同时乐于探索动态影像等多元媒介的表达方式。'),
      el('p', '', '喜欢从音乐、文学、文化与日常生活中寻找灵感，尝试将不同领域的内容转化为具有独特视觉语言的设计表达。乐于探索不同的创作形式，也注重作品本身的内容、情绪与视觉体验。'),
      el('p', '', '对我而言，设计是一种持续发现与表达的过程。保持好奇，尝试不同的可能性，并在每一次创作中寻找新的乐趣，让每一次创作都拥有自己的故事与性格。')
    );

    const contact = el('section', 'about-contact');
    contact.append(el('h2', '', '联系方式/Contact me'));
    const details = el('dl', 'about-contact-details');
    for (const [label, value, href] of [
      ['电话', '13082714765', 'tel:13082714765'],
      ['邮箱', 'gjh13082714765@163.com', 'mailto:gjh13082714765@163.com'],
      ['微信', 'hao13764894394']
    ]) {
      const item = el('dd', '', href ? undefined : value);
      if (href) item.append(link(href, '', value));
      details.append(el('dt', '', label), item);
    }
    const qr = el('figure', 'about-qr');
    const code = el('img');
    Object.assign(code, { src: 'assets/about-wechat-v2.png', alt: '顾金昊的微信二维码', width: 757, height: 757 });
    qr.append(code);
    contact.append(details, qr);
    const sidebar = el('div', 'about-sidebar');
    sidebar.append(portrait, contact);
    grid.append(sidebar, bio);
    page.append(grid);
  } else { page.append(el('h1', '', 'Contact'), el('p', '', '联系方式待补充。')); }
  main.append(page);
}
function cleanRoute() {
  cleanups.splice(0).forEach(fn => fn());
  carousels.clear(); visibleVideos.forEach(v => v.pause()); visibleVideos.clear();
  main.querySelectorAll('video').forEach(v => v.pause());
  main.replaceChildren(); dots.replaceChildren(); dots.hidden = true;
  header.classList.remove('on-cover'); document.querySelector('.site-nav').classList.remove('open');
  document.querySelector('#menuToggle').ariaExpanded = 'false';
}
function route() {
  const hash = location.hash.replace(/^#/, '') || 'home';
  if (activeRoute) savedScroll.set(activeRoute, scrollY);
  activeRoute = hash; const token = ++routeToken; cleanRoute();
  document.querySelector('#searchLink').hidden = hash === 'about';
  scrollTo({ top: 0, behavior: 'instant' });
  const project = hash.startsWith('project/') ? projectById.get(decodeURIComponent(hash.slice(8))) : null;
  if (project) renderProject(project);
  else if (hash === 'work') renderWork();
  else if (hash === 'about' || hash === 'contact') renderInfo(hash);
  else renderHome();
  document.querySelectorAll('[data-route]').forEach(a => {
    if (a.dataset.route === hash) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  requestAnimationFrame(() => {
    if (token !== routeToken) return;
    scrollTo({ top: savedScroll.get(hash) || 0, behavior: 'instant' });
    dispatchEvent(new Event('scroll'));
  });
}
addEventListener('hashchange', route);
document.querySelector('#menuToggle').onclick = () => {
  const nav = document.querySelector('.site-nav'); const open = nav.classList.toggle('open');
  document.querySelector('#menuToggle').ariaExpanded = String(open);
};
document.querySelector('#searchLink').onclick = () => requestAnimationFrame(() => document.querySelector('.work-search')?.focus());
// Full-size viewer always keeps the original ratio.
const lightbox = document.querySelector('#lightbox');
function openLightbox(sources, index) {
  lightboxSources = sources; lightboxIndex = index;
  updateLightbox(); lightbox.showModal();
}
function updateLightbox() {
  const src = lightboxSources[lightboxIndex]; const img = lightbox.querySelector('img');
  img.src = src; img.alt = ASSETS[src].original;
}
function stepLightbox(direction) { lightboxIndex = (lightboxIndex + direction + lightboxSources.length) % lightboxSources.length; updateLightbox(); }
lightbox.querySelector('.lightbox-close').onclick = () => lightbox.close();
lightbox.querySelector('.lightbox-prev').onclick = () => stepLightbox(-1);
lightbox.querySelector('.lightbox-next').onclick = () => stepLightbox(1);
lightbox.addEventListener('keydown', e => { if (e.key === 'ArrowRight') stepLightbox(1); if (e.key === 'ArrowLeft') stepLightbox(-1); });
document.addEventListener('visibilitychange', () => { if (document.hidden) visibleVideos.forEach(v => v.pause()); else if (!reduceMotion.matches) visibleVideos.forEach(resumeCoverVideo); });
// Named functions retained for direct project review and compatibility.
window.navHome = () => { location.hash = 'home'; };
window.navWork = () => { location.hash = 'work'; };
window.openProject = id => { location.hash = 'project/' + id; };
window.navBack = () => history.back();
route();
