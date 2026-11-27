// ==================================================================
// 足迹地图 · 交互逻辑（Mapbox GL JS）
//   1. 立体地球 / 平面地图 按缩放级别自动切换（带迟滞）
//   2. 底图：标准为中国版审图样式；另有地形（全球样式）
//   3. 到访地区根据 visitedCities 自动点亮（浅蓝色），访客不可修改
//   4. 立体地球：贴一张本地地形图纹理（高程分层设色 + 晕渲），
//      不再使用「绿色大陆 / 蓝色海洋」的纯色方案
//   5. 日夜光照：地球模式按当前时间压暗背光半球，夜半球叠加城市灯光，
//      晨昏线每 5 分钟刷新
// ==================================================================
(function () {
    'use strict';

    const CONFIG = window.FOOTPRINT_CONFIG || {};
    const DATA = window.FOOTPRINT_DATA || { regions: { features: [] }, nineDash: null };
    const VIEW = Object.assign({
        center: [104.1954, 35.8617],
        globeZoom: 2.05,
        flatEnterZoom: 3.45,
        globeBackZoom: 3.12,
        minZoom: 1.2,
        maxZoom: 17
    }, CONFIG.view || {});

    // ---- 点亮色：浅蓝 ----
    const COLORS = {
        litFill: '#7dd3fc',
        litLine: '#0ea5e9',
        boundary: '#94a3b8',
        nineDash: '#8fa3b8'
    };

    // 墨卡托世界范围（±85.051°），用于 image source 对齐
    const WORLD_COORDS = [
        [-180, 85.051129],
        [180, 85.051129],
        [180, -85.051129],
        [-180, -85.051129]
    ];

    // ---- DOM ----
    const el = {
        map: document.getElementById('map'),
        bar: document.querySelector('.basemap-bar'),
        zoomIn: document.getElementById('zoomIn'),
        zoomOut: document.getElementById('zoomOut'),
        resetView: document.getElementById('resetView'),
        attribution: document.getElementById('attribution'),
        toast: document.getElementById('toast'),
        loading: document.getElementById('loading'),
        setup: document.getElementById('setup')
    };

    // ==================================================================
    // URL 参数
    // ==================================================================
    const urlParams = new URLSearchParams(location.search);

    // ---- Mapbox 令牌（必填）----
    // 优先取 token.js（构建注入），其次 config.js，最后 URL 参数
    const TOKEN = String(window.FOOTPRINT_TOKEN || CONFIG.mapboxToken || urlParams.get('token') || '').trim();
    const HAS_TOKEN = /^pk\.[A-Za-z0-9._-]{8,}/.test(TOKEN);

    function showSetup(reason) {
        el.loading.style.display = 'none';
        el.setup.hidden = false;
        document.body.classList.add('is-setup');
        if (reason === 'invalid') {
            const title = el.setup.querySelector('h2');
            if (title) title.textContent = 'Mapbox 令牌无效或已过期';
        }
        console.warn('[footprint] 未配置或无效的 Mapbox 令牌，已显示配置引导。');
    }

    if (typeof mapboxgl === 'undefined') {
        el.loading.innerHTML = '<span>Mapbox GL JS 加载失败，请检查网络或 CDN 可达性</span>';
        console.error('[footprint] mapbox-gl 未加载');
        return;
    }
    if (!HAS_TOKEN) {
        showSetup();
        return;
    }
    mapboxgl.accessToken = TOKEN;

    // ==================================================================
    // 底图（标准底图使用 Mapbox 中国版样式，审图通过；地形为全球样式）
    // ==================================================================
    const BM = CONFIG.basemaps || {};
    const STYLES = {
        standard: BM.standard || 'mapbox://styles/mapbox/light-zh-v1',
        terrain: BM.terrain || 'mapbox://styles/mapbox/outdoors-v12'
    };
    const BASEMAPS = {
        standard: {
            attribution: '© <a href="https://www.mapbox.cn/" target="_blank" rel="noreferrer">Mapbox 中国</a> © eMapgo'
        },
        terrain: {
            attribution: '© <a href="https://www.mapbox.com/about/maps/" target="_blank" rel="noreferrer">Mapbox</a> © <a href="https://www.openstreetmap.org/about/" target="_blank" rel="noreferrer">OpenStreetMap</a>'
        }
    };

    let currentBasemap = BASEMAPS[BM.default] ? BM.default : 'standard';
    const urlBasemap = urlParams.get('bm');
    if (urlBasemap && BASEMAPS[urlBasemap]) currentBasemap = urlBasemap;

    // ---- 支持通过 URL 指定初始视角：?lng=116.4&lat=39.9&z=5.4 ----
    const urlLng = Number(urlParams.get('lng'));
    const urlLat = Number(urlParams.get('lat'));
    const urlZoom = Number(urlParams.get('z'));
    if (urlParams.get('lng') && urlParams.get('lat') && isFinite(urlLng) && isFinite(urlLat)) {
        VIEW.center = [urlLng, urlLat];
    }
    if (urlParams.get('z') && isFinite(urlZoom)) {
        VIEW.globeZoom = Math.min(VIEW.maxZoom, Math.max(VIEW.minZoom, urlZoom));
    }

    // ==================================================================
    // 足迹点亮集合：启动时由 visitedCities 一次性推导
    // ==================================================================
    const CITIES = Array.isArray(CONFIG.visitedCities) ? CONFIG.visitedCities : [];
    const litSet = new Set();
    const regionByName = new Map();

    DATA.regions.features.forEach(function (f) {
        regionByName.set(f.properties.name, f);
    });

    // 地名 -> 第二级行政区；县级地名通过 regionAliases 映射到所属地级市
    function resolveRegion(name) {
        const raw = String(name || '').trim();
        if (!raw) return null;
        const alias = (CONFIG.regionAliases || {})[raw];
        const candidates = [raw, alias].filter(Boolean);

        for (let i = 0; i < candidates.length; i++) {
            const feature = regionByName.get(candidates[i]);
            if (feature) return feature;
        }
        // 兜底：去掉行政级别后缀后做前缀匹配
        for (let i = 0; i < candidates.length; i++) {
            const stem = candidates[i].replace(/(特别行政区|自治州|自治县|地区|盟|市|县|区|旗)$/, '');
            if (stem.length < 2) continue;
            const hit = DATA.regions.features.find(function (f) {
                return f.properties.name.indexOf(stem) === 0;
            });
            if (hit) return hit;
        }
        return null;
    }

    (function deriveLitRegions() {
        const missing = [];
        CITIES.forEach(function (city) {
            const region = resolveRegion(city.name);
            if (region) litSet.add(region.properties.adcode);
            else missing.push(city.name);
        });
        if (missing.length) {
            console.warn('[footprint] 以下地点未匹配到行政区划：' + missing.join('、'));
            setTimeout(function () {
                toast('有 ' + missing.length + ' 个地点未匹配到行政区划：' + missing.join('、'), 5200);
            }, 1400);
        }
    })();

    // ==================================================================
    // 地图初始化
    // ==================================================================
    let map;
    try {
        map = new mapboxgl.Map({
            container: el.map,
            style: STYLES[currentBasemap],
            center: VIEW.center,
            zoom: VIEW.globeZoom,
            minZoom: VIEW.minZoom,
            maxZoom: VIEW.maxZoom,
            maxPitch: 0,
            dragRotate: false,
            pitchWithRotate: false,
            touchPitch: false,
            attributionControl: false,
            fadeDuration: 200
        });
    } catch (err) {
        el.loading.innerHTML = '<span>地图初始化失败：' + (err && err.message ? err.message : '未知错误') + '</span>';
        console.error(err);
        return;
    }

    window.footprintMap = map; // 便于调试

    // 大气 / 星空：蓝色边缘光 + 深空，参考高德地球的大气观感
    const FOG = {
        range: [-1, 2],
        color: '#0a2b4a',
        'horizon-blend': 0.02,
        'high-color': '#3f9df0',
        'space-color': '#02040a',
        'star-intensity': 0.85
    };

    // ==================================================================
    // 地球外观（仅立体地球模式）
    //   地表由本地地形瓦片 assets/terrain/3/ 提供（高程分层设色 + 晕渲），
    //   矢量底图只保留国界、地名等注记，并把文字改成白色以适配暗色球体。
    // ==================================================================
    const EARTH = {
        ocean: '#0e2b42',
        label: '#f4f9ff',
        labelHalo: 'rgba(6, 16, 26, 0.92)'
    };

    const paletteEdits = [];

    function paintLayer(id, prop, value) {
        if (!map.getLayer(id)) return;
        for (let i = 0; i < paletteEdits.length; i++) {
            if (paletteEdits[i].id === id && paletteEdits[i].prop === prop) {
                map.setPaintProperty(id, prop, value);
                return;
            }
        }
        const prev = map.getPaintProperty(id, prop);
        paletteEdits.push({ id: id, prop: prop, original: prev === undefined ? null : prev });
        map.setPaintProperty(id, prop, value);
    }

    function applyEarthPalette(on) {
        if (!on) {
            paletteEdits.forEach(function (e) {
                if (map.getLayer(e.id)) map.setPaintProperty(e.id, e.prop, e.original);
            });
            paletteEdits.length = 0;
            return;
        }
        // 注意：style.load 阶段 isStyleLoaded() 可能仍为 false，只检查样式对象是否可用
        const style = map.getStyle();
        if (!style || !style.layers) return;

        style.layers.forEach(function (layer) {
            const id = layer.id;
            const src = layer['source-layer'];
            if (layer.ref) return; // ref 图层不能单独设置 paint

            if (layer.type === 'background') {
                paintLayer(id, 'background-color', EARTH.ocean);
            } else if (layer.type === 'fill' && src === 'water') {
                paintLayer(id, 'fill-color', EARTH.ocean);
            } else if (layer.type === 'symbol' && (src === 'place_label' || src === 'natural_label' ||
                src === 'country_label' || src === 'state_label' || src === 'water_label' ||
                src === 'marine_label' || src === 'waterway_label')) {
                paintLayer(id, 'text-color', EARTH.label);
                paintLayer(id, 'text-halo-color', EARTH.labelHalo);
            }
        });
    }

    function syncEarthPalette() {
        applyEarthPalette(currentMode === 'globe');
    }

    // ==================================================================
    // 地形球面（仅立体地球模式）
    //   2048² Web Mercator 底纹，压在矢量底图之上、国界与地名之下；
    //   平面模式隐藏，保证放大后仍是审图通过的中国版底图。
    // ==================================================================
    const GLOBE_SURFACE = {
        sourceId: 'globe-surface',
        layerId: 'globe-surface',
        tiles: 'assets/terrain/{z}/{x}_{y}.jpg'
    };

    // 球面与夜色都要压在国界、地名之下：优先找第一条国界，退而求其次找第一个符号图层
    function firstOverlayLayerId() {
        const style = map.getStyle();
        if (!style || !style.layers) return undefined;
        for (let i = 0; i < style.layers.length; i++) {
            const layer = style.layers[i];
            if (layer.type === 'symbol' || /^admin-/.test(layer.id)) return layer.id;
        }
        return undefined;
    }

    function ensureGlobeSurface() {
        if (!map.getSource(GLOBE_SURFACE.sourceId)) {
            map.addSource(GLOBE_SURFACE.sourceId, {
                type: 'raster',
                tiles: [GLOBE_SURFACE.tiles],
                tileSize: 256,
                minzoom: 3,
                maxzoom: 3
            });
        }
        if (!map.getLayer(GLOBE_SURFACE.layerId)) {
            map.addLayer({
                id: GLOBE_SURFACE.layerId,
                type: 'raster',
                source: GLOBE_SURFACE.sourceId,
                paint: {
                    'raster-opacity': 1,
                    'raster-fade-duration': 0,
                    'raster-resampling': 'linear'
                }
            }, firstOverlayLayerId());
        }
        syncGlobeSurface();
    }

    function syncGlobeSurface() {
        if (!map.getLayer(GLOBE_SURFACE.layerId)) return;
        const on = currentMode === 'globe';
        map.setLayoutProperty(GLOBE_SURFACE.layerId, 'visibility', on ? 'visible' : 'none');
    }

    // ==================================================================
    // 日夜光照（仅立体地球模式）
    //   按当前时间算出太阳直射点，生成一张墨卡托对齐的夜色纹理，
    //   作为 raster 图层压在球面纹理之上、国界与地名之下；
    //   夜半球同时叠加城市灯光（assets/earth-lights.jpg）。
    // ==================================================================
    const NIGHT = {
        sourceId: 'night-shade',
        layerId: 'night-shade',
        size: 1536,          // 夜色纹理边长（墨卡托）
        lightSize: 2048,     // 灯光贴图边长（墨卡托）
        shadeAlpha: 0.88,
        lights: null,        // Uint8Array：城市灯光强度
        url: '',
        stamp: 0
    };

    // 太阳直射点：赤纬用年内日角近似，经度按 UTC 时间 + 均时差修正
    function subsolarPoint(date) {
        const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
        const dayOfYear = (date.getTime() - yearStart) / 86400000 + 1;
        const decl = -23.44 * Math.cos(2 * Math.PI * (dayOfYear + 10) / 365.24);
        const b = 2 * Math.PI * (dayOfYear - 81) / 364;
        const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b); // 分钟
        const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
        const lon = ((15 * (12 - utcHours - eot / 60) + 540) % 360) - 180;
        return { lat: decl, lon: lon };
    }

    function buildNightTexture(date) {
        const size = NIGHT.size;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        const img = ctx.createImageData(size, size);
        const data = img.data;
        const rad = Math.PI / 180;
        const sun = subsolarPoint(date);
        const sinSun = Math.sin(sun.lat * rad);
        const cosSun = Math.cos(sun.lat * rad);
        // 太阳高度角 +6°（白昼边界）与 -16°（全黑夜）对应的天顶角余弦
        const dayCos = Math.cos(84 * rad);
        const darkCos = Math.cos(106 * rad);
        const span = dayCos - darkCos;
        const lights = NIGHT.lights;
        const LS = NIGHT.lightSize;
        const step = LS / size;

        for (let y = 0; y < size; y++) {
            const mercN = 1 - 2 * (y + 0.5) / size;
            const lat = Math.atan(Math.sinh(Math.PI * mercN));
            const sinLat = Math.sin(lat);
            const cosLat = Math.cos(lat);
            const base = sinLat * sinSun;

            // 灯光贴图的双线性采样行
            let ly0 = 0, ly1 = 0, ty = 0;
            if (lights) {
                const fy = (y + 0.5) * step - 0.5;
                ly0 = Math.floor(fy);
                ty = fy - ly0;
                ly0 = Math.max(0, Math.min(LS - 1, ly0));
                ly1 = Math.min(LS - 1, ly0 + 1);
            }

            for (let x = 0; x < size; x++) {
                const lon = -180 + 360 * (x + 0.5) / size;
                const cosZ = base + cosLat * cosSun * Math.cos((lon - sun.lon) * rad);
                let t = (dayCos - cosZ) / span;
                if (t <= 0) continue;
                if (t > 1) t = 1;
                t = t * t * (3 - 2 * t);

                // 城市灯光：越接近深夜越亮
                let glow = 0;
                if (lights) {
                    const fx = (x + 0.5) * step - 0.5;
                    let lx0 = Math.floor(fx);
                    const tx = fx - lx0;
                    lx0 = Math.max(0, Math.min(LS - 1, lx0));
                    const lx1 = Math.min(LS - 1, lx0 + 1);
                    const v00 = lights[ly0 * LS + lx0], v10 = lights[ly0 * LS + lx1];
                    const v01 = lights[ly1 * LS + lx0], v11 = lights[ly1 * LS + lx1];
                    glow = ((v00 + (v10 - v00) * tx) * (1 - ty) + (v01 + (v11 - v01) * tx) * ty) / 255;
                }
                const ls = glow * Math.min(1, t * 1.6);
                const k = ls * 1.22 > 1 ? 1 : ls * 1.22;
                const alpha = t * NIGHT.shadeAlpha + ls * 0.9;

                const i = (y * size + x) * 4;
                data[i] = 5 + 250 * k;
                data[i + 1] = 12 + 206 * k;
                data[i + 2] = 25 + 143 * k;
                data[i + 3] = (alpha > 0.965 ? 0.965 : alpha) * 255;
            }
        }
        ctx.putImageData(img, 0, 0);
        return canvas.toDataURL('image/png');
    }

    // 载入城市灯光贴图（R 通道即强度）
    function loadCityLights() {
        const img = new Image();
        img.decoding = 'async';
        img.onload = function () {
            try {
                const size = NIGHT.lightSize;
                const canvas = document.createElement('canvas');
                canvas.width = size;
                canvas.height = size;
                const ctx = canvas.getContext('2d', { willReadFrequently: true });
                ctx.drawImage(img, 0, 0, size, size);
                const px = ctx.getImageData(0, 0, size, size).data;
                const arr = new Uint8Array(size * size);
                for (let i = 0, j = 0; i < arr.length; i++, j += 4) arr[i] = px[j];
                NIGHT.lights = arr;
                NIGHT.url = '';
                refreshNight(true);
            } catch (err) {
                console.warn('[footprint] 城市灯光处理失败', err);
            }
        };
        img.onerror = function () {
            console.warn('[footprint] 城市灯光贴图加载失败，夜半球仅保留明暗');
        };
        img.src = 'assets/earth-lights.jpg';
    }

    function ensureNightLayer() {
        if (!NIGHT.url) {
            NIGHT.url = buildNightTexture(new Date());
            NIGHT.stamp = Date.now();
        }
        if (!map.getSource(NIGHT.sourceId)) {
            map.addSource(NIGHT.sourceId, {
                type: 'image',
                url: NIGHT.url,
                coordinates: WORLD_COORDS
            });
        }
        if (!map.getLayer(NIGHT.layerId)) {
            map.addLayer({
                id: NIGHT.layerId,
                type: 'raster',
                source: NIGHT.sourceId,
                paint: {
                    'raster-opacity': 1,
                    'raster-fade-duration': 0,
                    'raster-resampling': 'linear'
                }
            }, firstOverlayLayerId());
        }
        syncNightVisibility();
    }

    function syncNightVisibility() {
        if (!map.getLayer(NIGHT.layerId)) return;
        map.setLayoutProperty(NIGHT.layerId, 'visibility', currentMode === 'globe' ? 'visible' : 'none');
    }

    function refreshNight(force) {
        if (!map.getLayer(NIGHT.layerId)) return;
        const now = Date.now();
        if (!force && now - NIGHT.stamp < 300000) return;
        NIGHT.url = buildNightTexture(new Date(now));
        NIGHT.stamp = now;
        const src = map.getSource(NIGHT.sourceId);
        if (src && typeof src.updateImage === 'function') {
            src.updateImage({ url: NIGHT.url, coordinates: WORLD_COORDS });
        }
    }

    // 底部切换条占位，让球体视觉居中
    function syncMapPadding() {
        if (!map || typeof map.setPadding !== 'function') return;
        map.setPadding({ top: 0, left: 0, right: 0, bottom: 72 });
    }
    window.addEventListener('resize', syncMapPadding);

    // ==================================================================
    // 视图模式（立体地球 <-> 平面地图）
    // ==================================================================
    let currentMode = '';

    function applyProjection() {
        try {
            map.setProjection(currentMode === 'flat' ? 'mercator' : 'globe');
        } catch (err) {
            console.warn('[footprint] 投影切换失败', err);
        }
    }

    function applyMode(next) {
        if (!next) return;
        currentMode = next;
        applyProjection();
        document.body.dataset.mode = next;
        syncEarthPalette();
        syncGlobeSurface();
        syncNightVisibility();
        if (next === 'globe') refreshNight(false);
        updateMarkerOcclusion();
    }

    function syncMode() {
        if (!map.isStyleLoaded()) return;
        const z = map.getZoom();
        if (currentMode !== 'flat' && z >= VIEW.flatEnterZoom) applyMode('flat');
        else if (currentMode !== 'globe' && z <= VIEW.globeBackZoom) applyMode('globe');
    }

    // ==================================================================
    // 底图切换（setStyle 后重建业务图层）
    // ==================================================================
    function applyBasemap(key) {
        if (!BASEMAPS[key] || key === currentBasemap) return;
        currentBasemap = key;
        map.setStyle(STYLES[key]);
        updateBasemapUI();
        el.attribution.innerHTML = BASEMAPS[key].attribution;
    }

    function updateBasemapUI() {
        document.body.dataset.basemap = currentBasemap;
        Array.prototype.forEach.call(el.bar.querySelectorAll('[data-basemap]'), function (btn) {
            const active = btn.dataset.basemap === currentBasemap;
            btn.classList.toggle('is-active', active);
            btn.setAttribute('aria-pressed', String(active));
        });
    }

    // ==================================================================
    // 足迹标记（不同类型的到访使用不同颜色 + 弹窗详情）
    // ==================================================================
    const PIN_COLORS = {
        '旅游': '#2A81CB',
        '研学': '#2AAD27',
        '出差': '#F09B00',
        '探亲': '#9C2BCB',
        '住处': '#0F766E',
        'default': '#7B7B7B'
    };

    function pinSvg(color, isHome) {
        const glyph = isHome
            ? '<path d="M7.6 16.6 13 11.3l5.4 5.3v4.9H7.6z" fill="#ffffff"/>' +
              '<rect x="11.5" y="17.4" width="3" height="4.4" rx="0.6" fill="' + color + '"/>'
            : '<circle cx="13" cy="14.2" r="4.5" fill="#ffffff" fill-opacity="0.94"/>';
        const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="26" height="38" viewBox="0 0 26 38">' +
            '<path d="M13 36.6C13 36.6 24.6 24.4 24.6 14.2 24.6 7.6 19.4 2.4 13 2.4 6.6 2.4 1.4 7.6 1.4 14.2 1.4 24.4 13 36.6 13 36.6Z" ' +
            'fill="' + color + '" stroke="#ffffff" stroke-width="1.6"/>' + glyph + '</svg>';
        return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    }

    const ICONS = {};
    Object.keys(PIN_COLORS).forEach(function (type) {
        ICONS[type] = { icon: pinSvg(PIN_COLORS[type], type === '住处'), w: 26, h: 38 };
    });

    const markers = [];

    function escapeHtml(str) {
        return String(str == null ? '' : str).replace(/[&<>"']/g, function (ch) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
        });
    }

    function buildMarkers() {
        CITIES.forEach(function (city) {
            const icon = ICONS[city.type] || ICONS['default'];
            const wrap = document.createElement('div');
            wrap.className = 'city-marker';
            wrap.style.width = icon.w + 'px';
            wrap.style.height = icon.h + 'px';

            const img = document.createElement('img');
            img.src = icon.icon;
            img.width = icon.w;
            img.height = icon.h;
            img.alt = city.name;
            img.draggable = false;
            img.style.cssText = 'display:block;filter:drop-shadow(0 2px 3px rgba(16,24,40,0.30));';
            wrap.appendChild(img);

            const popup = new mapboxgl.Popup({
                offset: 20,
                maxWidth: '280px',
                closeButton: true,
                focusAfterOpen: false
            }).setHTML(
                '<h3>' + escapeHtml(city.name) + '</h3>' +
                '<p><strong>到访时间：</strong>' + escapeHtml(city.date) + '</p>' +
                '<p><strong>到访形式：</strong>' + escapeHtml(city.type) + '</p>' +
                '<p><strong>笔记：</strong>' + escapeHtml(city.note) + '</p>'
            );

            const marker = new mapboxgl.Marker({ element: wrap, anchor: 'bottom' })
                .setLngLat([city.lng, city.lat])
                .setPopup(popup)
                .addTo(map);

            // Mapbox 3 自带球体背面遮挡
            if (typeof marker.setOccludedOpacity === 'function') {
                marker.setOccludedOpacity(0);
            }

            markers.push({ marker: marker, element: wrap, lng: city.lng, lat: city.lat });
        });
    }

    // 老版本无 setOccludedOpacity 时自行判断球体背面
    function angularDistance(aLat, aLng, bLat, bLng) {
        const rad = Math.PI / 180;
        const dLat = (bLat - aLat) * rad;
        const dLng = (bLng - aLng) * rad;
        const h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 2 * Math.asin(Math.min(1, Math.sqrt(h))) / rad;
    }

    let occlusionFrame = 0;
    function updateMarkerOcclusion() {
        if (!markers.length) return;
        if (typeof markers[0].marker.setOccludedOpacity === 'function') return;
        if (currentMode !== 'globe') {
            markers.forEach(function (m) { m.element.classList.remove('is-behind'); });
            return;
        }
        if (occlusionFrame) return;
        occlusionFrame = requestAnimationFrame(function () {
            occlusionFrame = 0;
            const c = map.getCenter();
            markers.forEach(function (m) {
                const d = angularDistance(c.lat, c.lng, m.lat, m.lng);
                m.element.classList.toggle('is-behind', d > 88);
            });
        });
    }

    // ==================================================================
    // 业务图层（每次 setStyle 后重建）
    // ==================================================================
    function ensureLayers() {
        if (!map.getSource('regions')) {
            map.addSource('regions', { type: 'geojson', data: DATA.regions });
        }
        if (!map.getSource('nine-dash')) {
            map.addSource('nine-dash', {
                type: 'geojson',
                data: DATA.nineDash || { type: 'MultiLineString', coordinates: [] }
            });
        }

        // 点亮集合已确定，直接固化进筛选条件
        const LIT_FILTER = ['in', ['get', 'adcode'], ['literal', Array.from(litSet)]];

        if (!map.getLayer('region-hit')) {
            map.addLayer({
                id: 'region-hit',
                type: 'fill',
                source: 'regions',
                paint: { 'fill-color': '#000000', 'fill-opacity': 0 }
            });
        }
        if (!map.getLayer('region-fill')) {
            map.addLayer({
                id: 'region-fill',
                type: 'fill',
                source: 'regions',
                filter: LIT_FILTER,
                paint: {
                    'fill-color': COLORS.litFill,
                    'fill-opacity': 0.55
                }
            });
        }
        if (!map.getLayer('region-boundary')) {
            map.addLayer({
                id: 'region-boundary',
                type: 'line',
                source: 'regions',
                paint: {
                    'line-color': COLORS.boundary,
                    'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.35, 5, 0.6, 9, 1],
                    'line-opacity': ['interpolate', ['linear'], ['zoom'], 2, 0.06, 4, 0.16, 6, 0.28, 9, 0.4]
                }
            });
        }
        if (!map.getLayer('region-lit-line')) {
            map.addLayer({
                id: 'region-lit-line',
                type: 'line',
                source: 'regions',
                filter: LIT_FILTER,
                paint: {
                    'line-color': COLORS.litLine,
                    'line-width': 1.4,
                    'line-opacity': 0.95
                }
            });
        }
        if (!map.getLayer('nine-dash')) {
            map.addLayer({
                id: 'nine-dash',
                type: 'line',
                source: 'nine-dash',
                paint: {
                    'line-color': COLORS.nineDash,
                    'line-width': ['interpolate', ['linear'], ['zoom'], 2, 0.8, 6, 1.4],
                    'line-opacity': 0.6
                }
            });
        }
    }

    // ==================================================================
    // 地图交互：悬停提示（只读）
    // ==================================================================
    const tip = document.createElement('div');
    tip.className = 'region-tip';
    document.body.appendChild(tip);

    function showTip(evt, props) {
        const on = litSet.has(String(props.adcode));
        tip.innerHTML = '<b>' + escapeHtml(props.name) + '</b><span>' + (on ? '已点亮' : '未点亮') + '</span>';
        tip.style.left = evt.point.x + 'px';
        tip.style.top = evt.point.y + 'px';
        tip.classList.add('is-visible');
    }

    function hideTip() {
        tip.classList.remove('is-visible');
    }

    function bindMapEvents() {
        // 每次样式加载完成：铺球面地形、补齐业务图层、雾效、投影
        map.on('style.load', function () {
            if (!currentMode) currentMode = VIEW.globeZoom >= VIEW.flatEnterZoom ? 'flat' : 'globe';
            document.body.dataset.mode = currentMode;
            applyProjection();
            // 新样式已重置 paint，旧备份失效，重新套用地球外观
            paletteEdits.length = 0;
            ensureGlobeSurface();
            ensureLayers();
            ensureNightLayer();
            try { map.setFog(FOG); } catch (err) { /* noop */ }
            syncEarthPalette();
            syncMapPadding();
            revealMap();
        });

        map.on('load', function () {
            revealMap();
            updateMarkerOcclusion();
        });

        // 兜底：样式迟迟未就绪时也要让界面可用
        setTimeout(revealMap, 8000);

        map.on('zoom', syncMode);
        map.on('moveend', syncMode);
        map.on('move', updateMarkerOcclusion);

        map.on('mousemove', 'region-hit', function (evt) {
            if (!evt.features || !evt.features.length) return;
            showTip(evt, evt.features[0].properties);
        });

        map.on('mouseleave', 'region-hit', hideTip);
        map.on('mouseout', hideTip);

        let tokenErrorShown = false;
        map.on('error', function (evt) {
            const msg = (evt && evt.error && evt.error.message) || '';
            if (!tokenErrorShown && /token|401|403/i.test(msg)) {
                tokenErrorShown = true;
                showSetup('invalid');
            }
            console.warn('[map]', msg);
        });
    }

    // ==================================================================
    // UI 事件
    // ==================================================================
    let toastTimer = 0;
    function toast(message, duration) {
        el.toast.textContent = message;
        el.toast.classList.add('is-visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.toast.classList.remove('is-visible'); }, duration || 2600);
    }

    function revealMap() {
        if (revealMap.done) return;
        revealMap.done = true;
        el.loading.classList.add('is-done');
        setTimeout(function () { el.loading.style.display = 'none'; }, 450);
    }

    function bindUI() {
        Array.prototype.forEach.call(el.bar.querySelectorAll('[data-basemap]'), function (btn) {
            btn.addEventListener('click', function () { applyBasemap(btn.dataset.basemap); });
        });

        el.zoomIn.addEventListener('click', function () {
            map.easeTo({ zoom: Math.min(VIEW.maxZoom, map.getZoom() + 1), duration: 320 });
        });
        el.zoomOut.addEventListener('click', function () {
            map.easeTo({ zoom: Math.max(VIEW.minZoom, map.getZoom() - 1), duration: 320 });
        });
        el.resetView.addEventListener('click', function () {
            map.flyTo({ center: VIEW.center, zoom: VIEW.globeZoom, bearing: 0, pitch: 0, duration: 1600 });
        });

        document.addEventListener('keydown', function (evt) {
            if (evt.target && /input|textarea/i.test(evt.target.tagName)) return;
            if (evt.key === '+' || evt.key === '=') el.zoomIn.click();
            if (evt.key === '-' || evt.key === '_') el.zoomOut.click();
        });
    }

    // ==================================================================
    // 启动
    // ==================================================================
    buildMarkers();
    bindMapEvents();
    bindUI();
    updateBasemapUI();
    el.attribution.innerHTML = BASEMAPS[currentBasemap].attribution;
    loadCityLights();

    // 每 5 分钟刷新一次晨昏线（仅地球模式、页面可见时）
    setInterval(function () {
        if (document.hidden) return;
        if (currentMode === 'globe') refreshNight(false);
    }, 300000);

    console.log('足迹地图已就绪：' + CITIES.length + ' 座城市 / ' + litSet.size + ' 个地区已点亮');
})();
