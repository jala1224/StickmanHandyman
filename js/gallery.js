    // Load projects and create cards with interactive gallery view
    const apiBase = window.StickmanPortal?.readApiBase() || window.location.origin;
    const grid = document.getElementById('projects-grid');

    function getImageUrl(imagePath) {
        if (imagePath.startsWith('/api/gallery/')) {
            return `${apiBase}${imagePath}?v=public-gallery-2`;
        }

        const relativePath = imagePath.replace(/^\/?images\//, '');
        return `images/${relativePath.split('/').map(encodeURIComponent).join('/')}?v=gallery-speed-2`;
    }

    fetch(`${apiBase}/api/gallery/projects`)
        .then(response => {
            if (!response.ok) {
                throw new Error(`Gallery request failed (${response.status}).`);
            }
            return response.json();
        })
        .then(payload => {
            const projects = payload.projects;
            if (!Array.isArray(projects)) {
                throw new Error('Gallery project data is invalid.');
            }
            const preloadedImagePaths = new Set();
            const pendingPreloads = new Map();
            const preloadQueue = [];
            const priorities = { low: 0, auto: 1, high: 2 };
            let activePreloads = 0;

            function canPreload() {
                const connection = navigator.connection;
                return !connection?.saveData && !['slow-2g', '2g'].includes(connection?.effectiveType);
            }

            function runPreloads() {
                if (!canPreload()) return;
                preloadQueue.sort((a, b) => priorities[b.priority] - priorities[a.priority]);
                while (activePreloads < 2 && preloadQueue.length) {
                    const task = preloadQueue.shift();
                    const image = new Image();
                    task.image = image;
                    activePreloads += 1;
                    image.decoding = 'async';
                    image.fetchPriority = task.priority;
                    const finish = () => {
                        image.onload = null;
                        image.onerror = null;
                        pendingPreloads.delete(task.src);
                        activePreloads -= 1;
                        runPreloads();
                    };
                    image.onload = finish;
                    image.onerror = () => {
                        preloadedImagePaths.delete(task.src);
                        console.warn('Unable to preload gallery photo:', task.src);
                        finish();
                    };
                    image.src = task.src;
                }
            }

            function preloadImage(src, priority = 'low') {
                if (!src || !canPreload()) {
                    return;
                }

                const pending = pendingPreloads.get(src);
                if (pending && priorities[priority] > priorities[pending.priority]) {
                    pending.priority = priority;
                    if (pending.image) pending.image.fetchPriority = priority;
                }
                if (preloadedImagePaths.has(src)) {
                    runPreloads();
                    return;
                }
                preloadedImagePaths.add(src);
                const task = { src, priority, image: null };
                pendingPreloads.set(src, task);
                preloadQueue.push(task);
                runPreloads();
            }

            function preloadAdjacentProjectImages(projectIdx, imageIdx) {
                const project = projects[projectIdx];
                const imageCount = project.images.length;

                if (imageCount < 2) {
                    return;
                }

                const adjacentIndexes = new Set([
                    (imageIdx + 1) % imageCount,
                    (imageIdx - 1 + imageCount) % imageCount
                ]);

                adjacentIndexes.forEach((adjacentIdx) => {
                    preloadImage(getImageUrl(project.images[adjacentIdx]), 'auto');
                });
            }

            const visibleProjects = canPreload() && 'IntersectionObserver' in window
                ? new IntersectionObserver(entries => {
                    entries.forEach(entry => {
                        if (!entry.isIntersecting) return;
                        visibleProjects.unobserve(entry.target);
                        const card = entry.target;
                        const cover = card.querySelector('img');
                        const warm = () => {
                            const preload = () => preloadImage(getImageUrl(projects[Number(card.dataset.index)].images[0]));
                            if ('requestIdleCallback' in window) {
                                window.requestIdleCallback(preload, { timeout: 1000 });
                            } else {
                                window.setTimeout(preload, 200);
                            }
                        };
                        if (cover.complete && cover.naturalWidth) warm();
                        else cover.addEventListener('load', warm, { once: true });
                    });
                }, { rootMargin: '100px' })
                : null;

            projects.forEach((project, idx) => {
                const card = document.createElement('div');
                card.className = 'project-card';
                card.dataset.index = idx;

                const img = document.createElement('img');
                img.src = getImageUrl(project.preview || project.images[0]);
                img.alt = project.name;
                img.loading = idx === 0 ? 'eager' : 'lazy';
                img.decoding = 'async';
                img.fetchPriority = idx === 0 ? 'high' : 'auto';
                // Don't force dimensions - let CSS handle sizing

                const countPill = document.createElement('div');
                countPill.className = 'project-card-count-pill';
                countPill.textContent = `${project.images.length} image${project.images.length === 1 ? '' : 's'}`;

                const title = document.createElement('h3');
                title.textContent = project.name;

                card.appendChild(countPill);
                card.appendChild(img);
                card.appendChild(title);
                card.tabIndex = 0;
                card.setAttribute('role', 'button');
                const warm = () => preloadImage(getImageUrl(project.images[0]), 'high');
                card.addEventListener('pointerenter', warm);
                card.addEventListener('pointerdown', warm);
                card.addEventListener('focus', warm);
                card.addEventListener('keydown', event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        openGallery(idx);
                    }
                });
                card.addEventListener('click', () => openGallery(idx));
                grid.appendChild(card);
                visibleProjects?.observe(card);
            });

            // Modal overlay for gallery view
            const modal = document.createElement('div');
            modal.id = 'gallery-modal';
            modal.style.display = 'none';
            modal.innerHTML = `
                <div class="gallery-viewer">
                    <button class="close-modal" title="Close">&times;</button>
                    <div class="gallery-image-area">
                        <div class="gallery-count-pill"></div>
                        <img class="gallery-large-img" alt="" decoding="async" fetchpriority="high" />
                    </div>
                    <div class="gallery-header">
                        <button class="gallery-prev" title="Previous">&#8592;</button>
                        <div class="gallery-title"></div>
                        <button class="gallery-next" title="Next">&#8594;</button>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);

            let currentProjectIdx = 0;
            let currentImgIdx = 0;
            let touchStartX = 0;
            let touchStartY = 0;
            let lockedScrollY = 0;
            const imageArea = modal.querySelector('.gallery-image-area');
            const largeImg = modal.querySelector('.gallery-large-img');
            const countPill = modal.querySelector('.gallery-count-pill');

            function shouldLockBackgroundScroll() {
                return window.matchMedia('(max-width: 1024px), (hover: none) and (pointer: coarse)').matches;
            }

            function lockBackgroundScroll() {
                if (!shouldLockBackgroundScroll() || document.body.classList.contains('gallery-scroll-locked')) {
                    return;
                }

                lockedScrollY = window.scrollY || window.pageYOffset || 0;
                document.body.classList.add('gallery-scroll-locked');
                document.body.style.top = `-${lockedScrollY}px`;
            }

            function unlockBackgroundScroll() {
                if (!document.body.classList.contains('gallery-scroll-locked')) {
                    return;
                }

                document.body.classList.remove('gallery-scroll-locked');
                document.body.style.top = '';
                window.scrollTo(0, lockedScrollY);
            }

            function updateMobileImageAreaOrientation() {
                if (!window.matchMedia('(max-width: 768px)').matches) {
                    imageArea.classList.remove('is-portrait', 'is-landscape');
                    return;
                }

                if (!largeImg.naturalWidth || !largeImg.naturalHeight) {
                    return;
                }

                const isPortrait = largeImg.naturalHeight > largeImg.naturalWidth;
                imageArea.classList.toggle('is-portrait', isPortrait);
                imageArea.classList.toggle('is-landscape', !isPortrait);
            }

            function openGallery(projectIdx) {
                currentProjectIdx = projectIdx;
                currentImgIdx = 0;
                showGalleryImage();
                modal.style.display = 'flex';
                grid.parentElement.insertAdjacentElement('afterend', modal);
                lockBackgroundScroll();
            }

            function closeGallery() {
                modal.style.display = 'none';
                unlockBackgroundScroll();
            }

            function showGalleryImage() {
                const project = projects[currentProjectIdx];
                const imgList = project.images;
                const currentSrc = getImageUrl(imgList[currentImgIdx]);
                largeImg.onload = updateMobileImageAreaOrientation;
                largeImg.onerror = () => {
                    preloadedImagePaths.delete(currentSrc);
                    console.error('Unable to load gallery photo:', currentSrc);
                    countPill.textContent = 'Photo unavailable. Reopen this project to retry.';
                };
                largeImg.src = currentSrc;
                largeImg.alt = project.name;
                modal.querySelector('.gallery-title').textContent = project.name;
                countPill.textContent = `${currentImgIdx + 1} / ${imgList.length}`;
                preloadedImagePaths.add(currentSrc);
                preloadAdjacentProjectImages(currentProjectIdx, currentImgIdx);

                if (largeImg.complete) {
                    updateMobileImageAreaOrientation();
                }
            }

            function showPreviousImage() {
                const project = projects[currentProjectIdx];
                currentImgIdx = (currentImgIdx - 1 + project.images.length) % project.images.length;
                showGalleryImage();
            }

            function showNextImage() {
                const project = projects[currentProjectIdx];
                currentImgIdx = (currentImgIdx + 1) % project.images.length;
                showGalleryImage();
            }

            modal.querySelector('.close-modal').onclick = closeGallery;
            modal.querySelector('.gallery-prev').onclick = function(e) {
                e.stopPropagation();
                showPreviousImage();
            };
            modal.querySelector('.gallery-next').onclick = function(e) {
                e.stopPropagation();
                showNextImage();
            };

            imageArea.addEventListener('touchstart', (e) => {
                const touch = e.changedTouches[0];
                touchStartX = touch.clientX;
                touchStartY = touch.clientY;
            }, { passive: true });

            imageArea.addEventListener('touchend', (e) => {
                const touch = e.changedTouches[0];
                const deltaX = touch.clientX - touchStartX;
                const deltaY = touch.clientY - touchStartY;
                const swipeThreshold = 40;

                // Handle horizontal swipes only and ignore mostly vertical gestures.
                if (Math.abs(deltaX) > swipeThreshold && Math.abs(deltaX) > Math.abs(deltaY)) {
                    if (deltaX < 0) {
                        showNextImage();
                    } else {
                        showPreviousImage();
                    }
                }
            }, { passive: true });

            // Close modal on background click
            modal.onclick = function(e) {
                if (e.target === modal) closeGallery();
            };

            window.addEventListener('resize', updateMobileImageAreaOrientation);
        })
        .catch(error => {
            console.error('Error loading projects:', error);
            const message = document.createElement('p');
            message.className = 'admin-empty';
            message.textContent = 'The project gallery is temporarily unavailable. Please try again later.';
            grid.replaceChildren(message);
        });
