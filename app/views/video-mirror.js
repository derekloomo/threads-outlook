(() => {
  'use strict';

  const TCO = (window.TCO = window.TCO || {});

  class VideoMirror {
    constructor(opts = {}) {
      this.session = null;
      this._detached = null;
      this.onToast = typeof opts.onToast === 'function' ? opts.onToast : null;
      this.getStrings = typeof opts.getStrings === 'function' ? opts.getStrings : null;
    }

    _toast(key, opts) {
      const tr = opts?.strings || this.getStrings?.() || TCO.I18N.en;
      const msg = tr?.toasts?.[key] || TCO.I18N.en.toasts?.[key] || '';
      if (!msg) return;
      if (typeof opts?.toast === 'function') opts.toast(msg);
      else if (this.onToast) this.onToast(msg);
    }

    isActive(key) {
      if (!this.session) return false;
      if (key === undefined || key === null) return true;
      return this.session.key === key;
    }

    toggle(key, wrap, opts) {
      if (!key || !wrap) return false;
      const cur = this.session;
      if (cur && cur.key === key && cur.wrap === wrap) {
        if (!cur.orig || !document.contains(cur.orig)) {
          this.stop();
        } else {
          if (cur.orig.paused || cur.orig.ended) {
            cur.wantPlay = true;
            try { cur.orig.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) {}
            if (cur.orig.ended) {
              try { cur.orig.currentTime = 0; } catch (_) {}
            }
            cur.attach?.();
            cur.orig.play().catch(() => {});
            cur.mirror?.play().catch(() => {});
          } else {
            cur.wantPlay = false;
            cur.orig.pause();
          }
          cur.sync?.();
          return true;
        }
      }

      this.stop();
      const orig = TCO.Extractor?.getLiveVideo?.(key);
      if (!orig) {
        this._toast('videoMissing', opts);
        return false;
      }
      this.pauseBackgroundVideos(orig);
      const cap = orig.captureStream || orig.mozCaptureStream;
      if (typeof cap !== 'function') {
        this._toast('videoNoCapture', opts);
        return false;
      }

      try { orig.scrollIntoView({ block: 'center', behavior: 'instant' }); } catch (_) {}
      orig.muted = true;
      const session = {
        key,
        orig,
        cap,
        stream: null,
        mirror: null,
        wrap: null,
        wantPlay: true,
        seeking: false,
        attach: null,
        sync: null,
        off: null
      };
      if (!this._attach(session, wrap)) {
        this.stop();
        return false;
      }
      orig.play().catch(() => {});
      session.sync?.();
      return true;
    }

    toggleMute(key, wrap, opts) {
      if (!key || !wrap) return false;
      if (!this.session || this.session.key !== key) {
        this.toggle(key, wrap, opts);
      }
      const s = this.session;
      if (!s || s.key !== key || !s.orig) return false;
      s.orig.muted = !s.orig.muted;
      if (!s.orig.muted && s.orig.volume === 0) s.orig.volume = 1;
      s.sync?.();
      return true;
    }

    toggleFullscreen(wrap) {
      if (!wrap) return;
      if (document.fullscreenElement === wrap) {
        document.exitFullscreen?.().catch(() => {});
      } else {
        wrap.requestFullscreen?.().catch(() => {});
      }
    }

    detach() {
      const s = this.session;
      if (!s) return null;
      this.session = null;
      try { s.off?.(); } catch (_) {}
      try {
        if (s.mirror) {
          s.mirror.pause();
          s.mirror.srcObject = null;
        }
      } catch (_) {}
      s.off = null;
      s.mirror = null;
      s.wrap = null;
      this._detached = s;
      return s;
    }

    reattach(container) {
      const s = this._detached;
      if (!s) return false;
      this._detached = null;
      if (!container || !s.orig || !document.contains(s.orig)) {
        this._teardown(s);
        return false;
      }
      const wrap = Array.from(container.querySelectorAll('.tco-live-video'))
        .find((n) => n.dataset.vkey === s.key);
      if (wrap && this._attach(s, wrap)) {
        return true;
      }
      this._teardown(s);
      return false;
    }

    stop() {
      const active = this.session;
      const detached = this._detached;
      this.session = null;
      this._detached = null;
      if (active) this._teardown(active);
      if (detached && detached !== active) this._teardown(detached);
    }

    _teardown(s) {
      if (!s) return;
      try { s.off?.(); } catch (_) {}
      try {
        if (s._onAddTrack) {
          s.stream?.removeEventListener?.('addtrack', s._onAddTrack);
          s._onAddTrack = null;
        }
      } catch (_) {}
      try {
        s.orig?.pause();
        if (s.orig) s.orig.muted = true;
      } catch (_) {}
      try { s.stream?.getTracks().forEach((t) => t.stop()); } catch (_) {}
      try {
        if (s.mirror) {
          s.mirror.pause();
          s.mirror.srcObject = null;
        }
      } catch (_) {}
      s.off = null;
      s.attach = null;
      s.sync = null;
      s.mirror = null;
      s.wrap = null;
      s.stream = null;
      s._lastPaused = null;
      s._lastMuted = null;
    }

    _attach(s, wrap) {
      const mirror = wrap.querySelector('.tco-live-video-el');
      if (!mirror) return false;
      const playBtn = wrap.querySelector('[data-role="play"]');
      const muteBtn = wrap.querySelector('[data-role="mute"]');
      const seek = wrap.querySelector('[data-role="seek"]');
      const time = wrap.querySelector('[data-role="time"]');
      const { orig, cap } = s;

      s.wrap = wrap;
      s.mirror = mirror;
      s._lastPaused = null;
      s._lastMuted = null;
      this.session = s;

      const onAddTrack = () => {
        s.mirror?.play?.().catch(() => {});
      };

      const attach = () => {
        const live = s.stream && s.stream.getVideoTracks().some((t) => t.readyState === 'live');
        if (live && mirror.srcObject === s.stream) {
          if (!s._onAddTrack) {
            s._onAddTrack = onAddTrack;
            s.stream.addEventListener?.('addtrack', onAddTrack);
          }
          if (mirror.paused) mirror.play().catch(() => {});
          return true;
        }
        try {
          if (s.stream && !live) {
            if (s._onAddTrack) {
              s.stream.removeEventListener?.('addtrack', s._onAddTrack);
              s._onAddTrack = null;
            }
            s.stream.getTracks().forEach((t) => t.stop());
            s.stream = null;
          }
          if (!s.stream) {
            s.stream = cap.call(orig);
            s._onAddTrack = onAddTrack;
            s.stream.addEventListener?.('addtrack', onAddTrack);
          } else if (!s._onAddTrack) {
            s._onAddTrack = onAddTrack;
            s.stream.addEventListener?.('addtrack', onAddTrack);
          }
          mirror.muted = true;
          mirror.srcObject = s.stream;
          mirror.play().catch(() => {});
          return true;
        } catch (_) {
          return false;
        }
      };

      const sync = () => {
        const isPaused = Boolean(orig.paused || orig.ended);
        if (playBtn && isPaused !== s._lastPaused) {
          s._lastPaused = isPaused;
          playBtn.innerHTML = isPaused
            ? TCO.Icons.get('play')
            : TCO.Icons.get('pause');
        }
        const isMuted = Boolean(orig.muted || orig.volume === 0);
        if (muteBtn && isMuted !== s._lastMuted) {
          s._lastMuted = isMuted;
          muteBtn.innerHTML = isMuted
            ? TCO.Icons.get('volOff')
            : TCO.Icons.get('volOn');
        }
        const dur = orig.duration;
        const cur = orig.currentTime || 0;
        const hasDur = Number.isFinite(dur) && dur > 0;
        if (seek) {
          seek.disabled = !hasDur;
          if (!s.seeking && hasDur) {
            seek.value = String(Math.min(1000, Math.max(0, Math.round((cur / dur) * 1000))));
          }
        }
        if (time) {
          time.textContent = hasDur
            ? `${TCO.formatDuration(cur)} / ${TCO.formatDuration(dur)}`
            : TCO.formatDuration(cur);
        }
      };

      const onReady = () => {
        attach();
        if (s.wantPlay && orig.paused && !orig.ended) orig.play().catch(() => {});
        sync();
      };
      const onPlay = () => { attach(); sync(); };
      const onEnd = () => { if (!orig.loop) s.wantPlay = false; sync(); };
      const onSeekStart = () => { s.seeking = true; };
      const onSeekEnd = () => { s.seeking = false; };
      const onSeek = () => {
        if (Number.isFinite(orig.duration) && orig.duration > 0) {
          try { orig.currentTime = (Number(seek.value) / 1000) * orig.duration; } catch (_) {}
        }
      };

      ['loadedmetadata', 'loadeddata', 'canplay'].forEach((ev) => orig.addEventListener(ev, onReady));
      ['playing', 'play'].forEach((ev) => orig.addEventListener(ev, onPlay));
      ['pause', 'timeupdate', 'durationchange', 'volumechange'].forEach((ev) => orig.addEventListener(ev, sync));
      orig.addEventListener('ended', onEnd);
      if (seek) {
        seek.addEventListener('pointerdown', onSeekStart);
        seek.addEventListener('pointerup', onSeekEnd);
        seek.addEventListener('input', onSeek);
        seek.addEventListener('change', onSeekEnd);
      }

      s.attach = attach;
      s.sync = sync;
      s.off = () => {
        if (s._onAddTrack) {
          s.stream?.removeEventListener?.('addtrack', s._onAddTrack);
          s._onAddTrack = null;
        }
        ['loadedmetadata', 'loadeddata', 'canplay'].forEach((ev) => orig.removeEventListener(ev, onReady));
        ['playing', 'play'].forEach((ev) => orig.removeEventListener(ev, onPlay));
        ['pause', 'timeupdate', 'durationchange', 'volumechange'].forEach((ev) => orig.removeEventListener(ev, sync));
        orig.removeEventListener('ended', onEnd);
        if (seek) {
          seek.removeEventListener('pointerdown', onSeekStart);
          seek.removeEventListener('pointerup', onSeekEnd);
          seek.removeEventListener('input', onSeek);
          seek.removeEventListener('change', onSeekEnd);
        }
      };

      const ok = attach();
      sync();
      return ok;
    }

    pauseBackgroundVideos(activeOrig = this.session?.orig || null) {
      return VideoMirror.pauseBackgroundVideos(activeOrig);
    }

    static pauseBackgroundVideos(activeOrig = null) {
      if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return 0;
      const hidden = Boolean(document.hidden);
      let pausedCount = 0;
      for (const v of document.querySelectorAll('video')) {
        if (!v || typeof v.pause !== 'function') continue;
        const inAppRoot = Boolean(v.closest?.('#tco-app-root'));
        if (!hidden) {
          if (inAppRoot) continue;
          if (activeOrig && v === activeOrig) continue;
        }
        if (!v.paused && !v.ended) {
          try {
            v.pause();
            pausedCount++;
          } catch (_) {}
        }
      }
      return pausedCount;
    }
  }

  TCO.VideoMirror = VideoMirror;
})();
