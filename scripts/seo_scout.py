#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (c) 2026 Niklas Herlyn
"""Substrate Feed — Zero-Cost Keyword Scout, Live Trend Harvester & Open-Index Seeder.

Usage:
  # 1. Seed all 26 core hubs + curated anchor cards (works 100% offline too)
  python3 scripts/seo_scout.py --db .feed_social.sqlite3 --seed-core

  # 2. Enrich core hubs live from Feed's 24 open-web adapters (Bandcamp, arXiv, Marginalia, Archive, etc.)
  python3 scripts/seo_scout.py --db .feed_social.sqlite3 --seed-core --enrich --limit-per-topic 6

  # 3. Pull live daily Google Trends (DE + US) & Wikimedia top topics, filtered by blacklist
  python3 scripts/seo_scout.py --db .feed_social.sqlite3 --trends --trend-limit 8

  # 4. Run zero-cost Google Autocomplete long-tail keyword discovery
  python3 scripts/seo_scout.py --keywords "linux synth" "rss reader" "free clap plugin"

  # 5. Ping IndexNow (Bing, DuckDuckGo, Brave, Yandex) after deploy
  python3 scripts/seo_scout.py --db .feed_social.sqlite3 --ping-indexnow
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import feed_server
from seo_engine import DEFAULT_PUBLIC_ORIGIN, SeoIndexStore, slugify


# ---------------------------------------------------------------------------
# 26 Hand-Curated High-Intent Long-Tail Topic Hubs (Zero Em-Dashes, Human Tone)
# ---------------------------------------------------------------------------

CORE_TOPICS: list[dict] = [
    # ---- CLUSTER 1: AUDIO, DSP, SYNTHS & LINUX TOOLS ----
    {
        "slug": "free-clap-plugins-linux",
        "title": "Free CLAP Audio Plugins for Linux, macOS and Windows",
        "cluster": "audio-dsp",
        "lang": "en",
        "description": "Curated index of free native CLAP synths and studio effects for Linux, macOS and Windows with zero DRM, no accounts and polyphonic modulation.",
        "editorial_md": (
            "CLAP (Clever Audio Plugin) fixed most of the old friction around Linux audio plugins: clean polyphonic per-voice modulation, "
            "fast scanning in Bitwig, Reaper and standalone hosts, and zero proprietary license gates.\n\n"
            "This hub collects genuinely usable free CLAP instruments and utilities without bloated installers, mandatory cloud accounts "
            "or megabyte WebView wrappers. Every plugin linked below runs natively on Linux alongside macOS and Windows."
        ),
        "faq": [
            {"q": "Which DAWs support CLAP plugins natively on Linux?", "a": "Bitwig Studio, Reaper, Ardour (via recent builds), Studio One, FL Studio (Wine/native) and standalone CLAP hosts like Aethel MATRIX support CLAP directly."},
            {"q": "Where do I install .clap files on Linux?", "a": "Drop the .clap binary into ~/.clap/ for your user account or /usr/lib/clap/ system-wide, then rescan in your host."},
        ],
        "keywords": ["free clap plugins", "linux clap synth", "open source clap plugins", "zero drm audio plugins", "free vst3 clap linux"],
        "adapters": ["smallweb", "marginalia", "archive_audio"],
        "query": "CLAP audio plugin synth linux open source",
        "related": ["physical-modeling-synth-plugins", "linux-modular-synth-software", "zero-drm-audio-plugins", "through-zero-fm-synthesizers"],
    },
    {
        "slug": "physical-modeling-synth-plugins",
        "title": "Physical Modeling and Karplus-Strong Synth Plugins",
        "cluster": "audio-dsp",
        "lang": "en",
        "description": "Explore waveguide string synths, Karplus-Strong resonators, modal percussion engines and open DSP research for realistic and metallic physical modeling.",
        "editorial_md": (
            "Physical modeling synthesis replaces static sample playback with differential equations, digital waveguides and modal resonator banks. "
            "Instead of looping a recording of a string or concrete room, the engine simulates plucking position, damping, dispersion and bow friction in real time.\n\n"
            "Below you will find free and open physical modeling plugins, browser WebAssembly demos, and primary academic DSP papers on waveguides and modal synthesis."
        ),
        "faq": [
            {"q": "How does Karplus-Strong string synthesis work?", "a": "A short burst of filtered noise or mallet impulse feeds a fractional delay line tuned to the note period, with a low-pass damping filter inside the feedback loop."},
            {"q": "Why do cheap waveguide synths go out of tune on high notes?", "a": "The loop low-pass filter introduces phase delay. Accurate synths compensate for this fractional group delay so high octaves stay locked to 0 cents."},
        ],
        "keywords": ["physical modeling synth", "karplus strong vst", "free waveguide synth", "modal resonator plugin", "physical modeling dsp"],
        "adapters": ["arxiv", "smallweb", "marginalia", "freesound"],
        "query": "karplus strong waveguide physical modeling synthesis",
        "related": ["free-clap-plugins-linux", "through-zero-fm-synthesizers", "open-source-dsp-audio-papers-arxiv", "browser-webassembly-synthesizers"],
    },
    {
        "slug": "linux-modular-synth-software",
        "title": "Linux Modular Synth and Patchbay Software",
        "cluster": "audio-dsp",
        "lang": "en",
        "description": "Native Linux modular synthesizers, patchbay studios and CV/audio routing environments from classic Eurorack emulators to cable-free spatial desks.",
        "editorial_md": (
            "Linux has quietly become one of the best operating systems for modular audio work thanks to PipeWire low-latency routing and native CLAP/LV2 hosts. "
            "Still, many people get exhausted dragging skeuomorphic 3D cables across tiny jack circles.\n\n"
            "This page tracks both traditional rack environments (Cardinal, Bespoke, Pure Data, SuperCollider) and newer anti-skeuomorphic routing desks that run natively on Linux."
        ),
        "faq": [
            {"q": "Do I need JACK to run modular synth software on Linux in 2026?", "a": "No. PipeWire provides drop-in JACK and ALSA compatibility out of the box on Fedora, Ubuntu and Arch with low buffer latencies."},
        ],
        "keywords": ["linux modular synth", "open source modular synthesizer", "cardinal synth linux", "cable free modular audio", "modular clap host"],
        "adapters": ["smallweb", "marginalia", "peertube", "archive_audio"],
        "query": "linux modular synthesizer open source",
        "related": ["free-clap-plugins-linux", "buchla-vactrol-low-pass-gate-dsp", "zero-drm-audio-plugins"],
    },
    {
        "slug": "free-decentsampler-libraries",
        "title": "Free DecentSampler and SFZ Tape Instrument Libraries",
        "cluster": "audio-dsp",
        "lang": "en",
        "description": "Curated index of free and indie DecentSampler (.dspreset) and SFZ v2 libraries: analog tape textures, resonators, felt pianos and dub percussion.",
        "editorial_md": (
            "DecentSampler and SFZ v2 finally broke sample libraries out of expensive proprietary ecosystems. Plain XML/text presets plus 24-bit WAV files mean "
            "you can open an instrument on Linux, macOS, Windows or iOS without DRM or Kontakt player lock-in.\n\n"
            "Here we index characterful tape, acoustic, dub and ambient instruments built in open formats alongside free sample archives."
        ),
        "faq": [
            {"q": "What is the difference between DecentSampler and SFZ?", "a": "DecentSampler uses a single .dspreset XML format with a built-in free player across desktop and iOS, while SFZ is a fully open text specification playable in sfizz and LinuxSampler."},
        ],
        "keywords": ["decentsampler free", "free decentsampler libraries", "sfz tape instruments", "free ambient sample packs", "linux sampler instruments"],
        "adapters": ["bandcamp", "freesound", "archive_audio", "smallweb"],
        "query": "decentsampler sfz tape ambient instrument",
        "related": ["berlin-dub-techno-tape-archives", "internet-archive-free-audio-samples", "free-creative-commons-sound-effects"],
    },
    {
        "slug": "through-zero-fm-synthesizers",
        "title": "Through-Zero Linear FM and Phase Distortion Synthesizers",
        "cluster": "audio-dsp",
        "lang": "en",
        "description": "Guide and curated index for Through-Zero FM (TZFM), Casio/Buchla phase distortion, wavefolders and clean metallic synthesis without pitch drift.",
        "editorial_md": (
            "Ordinary exponential or standard linear FM often loses its fundamental pitch as modulation depth climbs. Through-Zero Linear FM reverses the carrier "
            "oscillator phase cleanly whenever instantaneous frequency crosses zero, keeping aggressive bell, glass and bass timbres rock-solid in tune.\n\n"
            "Paired with West-Coast wavefolders and phase distortion, TZFM covers everything from crystalline mallet harmonics to brutal industrial basslines."
        ),
        "faq": [
            {"q": "Why does Through-Zero FM stay in tune better than normal FM?", "a": "Because negative instantaneous frequency runs the oscillator backward instead of clamping at zero, preserving exact phase symmetry over each modulation cycle."},
        ],
        "keywords": ["through zero fm synth", "free tzfm plugin", "phase distortion synthesizer", "west coast wavefolder vst", "linear fm dsp"],
        "adapters": ["smallweb", "arxiv", "marginalia"],
        "query": "through zero FM phase distortion wavefolder synthesizer",
        "related": ["physical-modeling-synth-plugins", "buchla-vactrol-low-pass-gate-dsp", "free-clap-plugins-linux"],
    },
    {
        "slug": "zero-drm-audio-plugins",
        "title": "Zero-DRM and Open-Source Audio Plugins (No iLok, No Cloud)",
        "cluster": "audio-dsp",
        "lang": "en",
        "description": "Audio plugins that respect your machine: single small binaries, MIT/GPL/open-source DSP, zero iLok dongles, zero background daemon bloat.",
        "editorial_md": (
            "Modern audio production got buried under 800 MB installers, forced license managers and background updaters just to run a basic filter or compressor. "
            "You do not need a browser engine embedded inside an EQ.\n\n"
            "This collection highlights lightweight, DRM-free plugins (Airwindows, Aethel Audio, Surge XT, Dragonfly Reverb, ChowDSP and peers) that load in milliseconds and still open ten years from now."
        ),
        "faq": [
            {"q": "Can zero-DRM plugins still be commercial?", "a": "Yes. Indie developers like Valhalla DSP, u-he (serial key), Airwindows (Patreon) and Aethel Audio ship clean binaries without copy-protection drivers or online activation."},
        ],
        "keywords": ["zero drm audio plugins", "no ilok vst plugins", "lightweight open source vst", "airwindows alternatives", "drm free synth plugins"],
        "adapters": ["smallweb", "marginalia"],
        "query": "open source audio plugins no DRM airwindows chowdsp",
        "related": ["free-clap-plugins-linux", "free-mix-prep-channel-strip", "lufs-loudness-metering-tools"],
    },
    {
        "slug": "lufs-loudness-metering-tools",
        "title": "Free ITU-R BS.1770-4 LUFS and True Peak Metering Tools",
        "cluster": "audio-dsp",
        "lang": "en",
        "description": "Calibrated loudness meters, 4x oversampled True Peak detectors and stereo correlation scopes for mastering and club-ready mixes.",
        "editorial_md": (
            "Guessing loudness with RMS bars leads to clipped streaming masters or weak low-end translation. ITU-R BS.1770-4 K-weighted LUFS metering "
            "(Momentary, Short-Term, Integrated) combined with 4x oversampled True Peak detection tells you exactly how your mix hits streaming limiters and club PAs."
        ),
        "faq": [
            {"q": "Why do I need True Peak metering instead of sample peak?", "a": "Digital-to-analog reconstruction filters can create inter-sample peaks up to +1 to +2 dB above 0 dBFS, causing audible distortion in MP3/AAC encoders."},
        ],
        "keywords": ["free lufs meter plugin", "bs 1770 4 loudness meter", "true peak meter vst linux", "free mastering meter clap"],
        "adapters": ["smallweb", "marginalia", "arxiv"],
        "query": "ITU-R BS.1770 LUFS true peak loudness metering audio",
        "related": ["free-mix-prep-channel-strip", "zero-drm-audio-plugins", "free-clap-plugins-linux"],
    },
    {
        "slug": "buchla-vactrol-low-pass-gate-dsp",
        "title": "Low-Pass Gate (LPG) and Vactrol Analog Modeling DSP",
        "cluster": "audio-dsp",
        "lang": "en",
        "description": "How Buchla 292 optocoupler vactrols create organic percussive decay, plus free LPG plugins and ODE nonlinear filter models.",
        "editorial_md": (
            "A West-Coast Low-Pass Gate couples an LED and a cadmium-sulfide photoresistor (vactrol) to control both filter cutoff and amplitude at once. "
            "Because the photoresistor recovers nonlinearly with memory, a short trigger ping produces a woody, acoustic decay that standard ADSR envelopes rarely imitate."
        ),
        "faq": [
            {"q": "What makes a vactrol different from a normal VCA and low-pass filter?", "a": "A vactrol has fast optical attack and a sluggish, level-dependent multi-stage decay tail, naturally softening high harmonics as the note fades out."},
        ],
        "keywords": ["buchla 292 low pass gate", "vactrol lpg plugin", "west coast lpg vst", "liquid ode filter dsp"],
        "adapters": ["arxiv", "smallweb", "marginalia"],
        "query": "Buchla 292 vactrol low pass gate circuit modeling DSP",
        "related": ["linux-modular-synth-software", "through-zero-fm-synthesizers", "open-source-dsp-audio-papers-arxiv"],
    },
    {
        "slug": "free-mix-prep-channel-strip",
        "title": "Free Mix Prep, Mud Repair and Transient Shaper Plugins",
        "cluster": "audio-dsp",
        "lang": "en",
        "description": "Fast first-insert channel utilities: dynamic low-mid mud cleanup, Linkwitz-Riley sub-bass anchors and punchy transient shapers.",
        "editorial_md": (
            "Ninety percent of mixing fixes happen before you reach for flashy color plugins: high-passing sub rumble, clearing 200 to 400 Hz boxiness, "
            "locking sub-bass to mono and tightening drum attack/sustain without destroying low-end weight.\n\n"
            "This hub collects zero-latency mix-prep tools and transient shapers built for fast one-slot workflows."
        ),
        "faq": [
            {"q": "Why keep sub-bass separate during transient shaping?", "a": "Splitting the signal with a phase-coherent Linkwitz-Riley crossover lets you snap snare or kick attack without pumping or thinning out the sub fundamental below 120 Hz."},
        ],
        "keywords": ["free mix prep plugin", "mud repair eq plugin", "free transient shaper linux", "mono sub crossover plugin"],
        "adapters": ["smallweb", "marginalia"],
        "query": "transient shaper linkwitz riley mix prep audio dsp",
        "related": ["lufs-loudness-metering-tools", "zero-drm-audio-plugins", "free-clap-plugins-linux"],
    },
    {
        "slug": "browser-webassembly-synthesizers",
        "title": "WebAssembly Audio DSP and Browser Synthesizers (Zero Download)",
        "cluster": "audio-dsp",
        "lang": "en",
        "description": "Play real C++ and Rust audio engines compiled to WebAssembly directly in your browser using AudioWorklet and Web MIDI.",
        "editorial_md": (
            "AudioWorklet combined with WebAssembly allows exact native C++20 and Rust DSP engines to run inside a browser tab at 48 kHz with Web MIDI keyboard input "
            "and real-time oscilloscopes, requiring zero installation or account signup."
        ),
        "faq": [
            {"q": "Does WebAssembly run the exact same DSP math as a native VST3/CLAP?", "a": "Yes. When compiled from the same C++ or Rust DSP headers with Emscripten or wasm32, the sample-by-sample floating-point math matches the native plugin."},
        ],
        "keywords": ["browser synthesizer webassembly", "audioworklet c++ synth", "online synth web midi", "play vst in browser wasm"],
        "adapters": ["smallweb", "marginalia"],
        "query": "WebAssembly AudioWorklet synthesizer browser DSP",
        "related": ["physical-modeling-synth-plugins", "free-clap-plugins-linux", "offline-first-pwa-tools"],
    },

    # ---- CLUSTER 2: OPEN WEB, RSS, LOCAL-FIRST & SELF-HOSTING ----
    {
        "slug": "best-rss-reader-2026",
        "title": "Best Open-Source and Local-First RSS Readers (2026)",
        "cluster": "open-web",
        "lang": "en",
        "description": "Calm, chronological RSS and Atom readers for 2026: local-first 2D reading desks, self-hosted aggregators and zero-algorithm web feeds.",
        "editorial_md": (
            "As algorithmic social feeds drown in engagement bait and paywalls, plain RSS and Atom remain the most reliable way to follow independent blogs, "
            "YouTube channels, research preprints, Bandcamp labels and forums without a middleman.\n\n"
            "This hub compares calm open-source RSS readers (Feed, Miniflux, FreshRSS, NetNewsWire, Newsboat) and explains how to build a noise-free daily reading desk."
        ),
        "faq": [
            {"q": "Does RSS still work for YouTube, Reddit, Lemmy and Mastodon in 2026?", "a": "Yes. YouTube channels expose native Atom XML feeds, Mastodon profiles expose .rss URLs, and Lemmy/Discourse forums ship built-in RSS feeds."},
            {"q": "Why use a local-first RSS reader?", "a": "Your subscriptions, reading history and personal notes stay in your own browser or home server rather than being profiled by a cloud aggregator."},
        ],
        "keywords": ["best rss reader 2026", "open source rss reader", "local first rss reader", "self hosted rss aggregator", "rss reader without account"],
        "adapters": ["smallweb", "marginalia", "discourse", "lemmy"],
        "query": "best open source rss reader 2026 miniflux freshrss",
        "related": ["smallweb-indie-search-engines", "self-hosted-social-feed-alternatives", "rss-feed-discovery-and-atom-guide", "local-first-note-and-reading-apps"],
    },
    {
        "slug": "smallweb-indie-search-engines",
        "title": "Smallweb and Independent Blog Search Engines (Beyond SEO Spam)",
        "cluster": "open-web",
        "lang": "en",
        "description": "Search engines built for human personal blogs, handcrafted HTML pages, digital gardens and technical notes instead of affiliate content farms.",
        "editorial_md": (
            "Mainstream web search increasingly surfaces ad-heavy listicles and homogenized corporate pages. Smallweb search engines like Marginalia, Kagi Small Web, "
            "Wiby, Stract and curated open indexes deliberately favor lightweight, human-written sites with real technical depth and personality."
        ),
        "faq": [
            {"q": "What is the Smallweb?", "a": "The Smallweb (or IndieWeb) refers to non-commercial personal blogs, static HTML sites, zines, research notes and hobbyist directories built by individuals."},
        ],
        "keywords": ["smallweb search engine", "indie blog search", "marginalia search", "alternative search engines no seo spam", "personal websites directory"],
        "adapters": ["marginalia", "smallweb"],
        "query": "smallweb indieweb search engine personal blogs",
        "related": ["best-rss-reader-2026", "german-indie-web-rss-feeds", "self-hosted-social-feed-alternatives"],
    },
    {
        "slug": "self-hosted-social-feed-alternatives",
        "title": "Self-Hosted Social Feed and Decentralized Reader Alternatives",
        "cluster": "open-web",
        "lang": "en",
        "description": "Run your own independent social relay, ActivityPub server or federated reading desk without platform bans or centralized moderation surprises.",
        "editorial_md": (
            "Building an audience on a rented platform always carries one risk: a single trigger-happy moderator or policy flip can wipe out your account overnight. "
            "Self-hosted software like Substrate Feed, GoToSocial, Pleroma and Lemmy puts your identity, RSS streams and archives under your own domain."
        ),
        "faq": [
            {"q": "How much server RAM do I need for a personal self-hosted social relay?", "a": "Lightweight relays like Substrate Feed (pure Python stdlib + SQLite) or GoToSocial run comfortably on a 512 MB to 1 GB VPS or a Raspberry Pi."},
        ],
        "keywords": ["self hosted social network", "gotosocial vs mastodon", "decentralized rss social", "own domain fediverse", "self hosted feed relay"],
        "adapters": ["smallweb", "marginalia", "lemmy"],
        "query": "self hosted social relay gotosocial activitypub indie",
        "related": ["best-rss-reader-2026", "e2ee-private-group-sharing", "offline-first-pwa-tools"],
    },
    {
        "slug": "local-first-note-and-reading-apps",
        "title": "Local-First Reading, Bookmarking and Knowledge Sheet Apps",
        "cluster": "open-web",
        "lang": "en",
        "description": "Tools where your files, reading highlights, bookmarks and structured sheets live on your own disk first, with optional peer-to-peer or E2EE sync.",
        "editorial_md": (
            "Local-first software flips the cloud model: instant offline boot, zero loading spinners, full data ownership in plain Markdown/SQLite/JSON, "
            "and optional encrypted sync between your laptop and phone without trusting a SaaS backend."
        ),
        "faq": [
            {"q": "What defines a local-first web app?", "a": "Primary state lives in local storage or IndexedDB on your device so reads and writes happen instantaneously offline, with the network acting only as a sync layer."},
        ],
        "keywords": ["local first apps", "offline bookmark manager", "local first knowledge base", "open source obsidian alternative web", "private reading notes"],
        "adapters": ["smallweb", "marginalia", "arxiv"],
        "query": "local-first software CRDT offline reading notes",
        "related": ["offline-first-pwa-tools", "best-rss-reader-2026", "e2ee-private-group-sharing"],
    },
    {
        "slug": "offline-first-pwa-tools",
        "title": "Offline-First Progressive Web Apps Without Tracking",
        "cluster": "open-web",
        "lang": "en",
        "description": "Fast browser apps backed by Service Workers and WebCrypto that work cleanly on airplanes, trains and locked-down Linux desktops.",
        "editorial_md": (
            "A well-engineered Progressive Web App needs no app-store tax and boots in milliseconds straight from a local Service Worker cache. "
            "Combined with strict Content Security Policy headers and zero third-party analytics, offline-first PWAs feel closer to native tools than modern Electron apps."
        ),
        "faq": [
            {"q": "Can an offline PWA work with zero internet access after first load?", "a": "Yes. With a cache-first Service Worker shell and IndexedDB storage, the entire application opens and saves changes completely offline."},
        ],
        "keywords": ["offline first pwa", "privacy friendly web apps", "service worker offline app", "zero tracking browser tools"],
        "adapters": ["smallweb", "marginalia"],
        "query": "offline first PWA service worker zero tracking",
        "related": ["local-first-note-and-reading-apps", "browser-webassembly-synthesizers", "e2ee-private-group-sharing"],
    },
    {
        "slug": "e2ee-private-group-sharing",
        "title": "End-to-End Encrypted Private Link and Note Sharing Tools",
        "cluster": "open-web",
        "lang": "en",
        "description": "Share reading lists, notes and live sheets with close friends using browser WebCrypto (ECDH/AES-GCM) so even the relay server only sees ciphertext.",
        "editorial_md": (
            "Not everything belongs on the public web. Sometimes you just want to share a music sheet, link collection or private thread with five friends "
            "without creating accounts or handing plaintext messages to a tech giant. WebCrypto P-256/P-384 encryption makes blind relays practical straight in the browser."
        ),
        "faq": [
            {"q": "What is a blind relay?", "a": "A server that forwards and temporarily stores end-to-end encrypted blobs without ever possessing the decryption keys, so even a server compromise leaks no plaintext."},
        ],
        "keywords": ["e2ee note sharing", "encrypted link sharing", "webcrypto private rooms", "zero knowledge sync relay"],
        "adapters": ["smallweb", "marginalia", "arxiv"],
        "query": "end-to-end encrypted WebCrypto blind relay sharing",
        "related": ["self-hosted-social-feed-alternatives", "local-first-note-and-reading-apps", "offline-first-pwa-tools"],
    },
    {
        "slug": "rss-feed-discovery-and-atom-guide",
        "title": "How to Follow Blogs, Forums and YouTube via RSS and Atom",
        "cluster": "open-web",
        "lang": "en",
        "description": "Practical cheat sheet for finding hidden RSS/Atom URLs on YouTube, GitHub Releases, Mastodon, Lemmy, Substack, arXiv and personal blogs.",
        "editorial_md": (
            "Almost every major publishing tool still exposes standard XML feeds even when the website hides the orange icon. "
            "GitHub release pages end in /releases.atom, Mastodon accounts end in .rss, arXiv categories publish daily RSS feeds, "
            "and YouTube channels expose /feeds/videos.xml?channel_id=.... Dropping those into a single reader replaces ten noisy notification tabs."
        ),
        "faq": [
            {"q": "How do I get an RSS feed for a GitHub repository's releases?", "a": "Append /releases.atom to the repository URL, for example https://github.com/owner/repo/releases.atom."},
            {"q": "How do I follow a Mastodon or Lemmy community via RSS?", "a": "Add .rss to any Mastodon profile URL, or use /feeds/c/<community>.xml on any Lemmy instance."},
        ],
        "keywords": ["how to find rss feed url", "youtube channel rss feed", "github releases atom feed", "mastodon rss feed", "rss guide 2026"],
        "adapters": ["smallweb", "marginalia"],
        "query": "RSS Atom feed discovery youtube github guide",
        "related": ["best-rss-reader-2026", "smallweb-indie-search-engines", "german-indie-web-rss-feeds"],
    },
    {
        "slug": "german-indie-web-rss-feeds",
        "title": "Unabhängige deutschsprachige Blogs, RSS-Feeds und Netzarchive",
        "cluster": "open-web",
        "lang": "de",
        "description": "Kuratierte Übersicht deutschsprachiger Indie-Blogs, Technik-Notizen, Audio-Projekte, Kultur-Archive und offener RSS-Feeds abseits von Clickbait.",
        "editorial_md": (
            "Abseits großer News-Portale und Algorithmus-Timelines gibt es im deutschsprachigen Netz noch jede Menge starke, handgemachte Blogs, "
            "Werkstatt-Notizen, Musikarchive und Open-Source-Projekte mit sauberen RSS-Feeds.\n\n"
            "Diese Seite sammelt unabhängige Quellen, offene Archive und passende Feed-Blätter aus dem deutschsprachigen Raum."
        ),
        "faq": [
            {"q": "Wie abonniere ich deutschsprachige Blogs ohne Account?", "a": "Einfach die Blog-URL oder den RSS/Atom-Link in einen lokalen RSS-Reader wie Feed einfügen. Feed erkennt die meisten Feed-URLs direkt von der Startseite."},
        ],
        "keywords": ["deutsche indie blogs rss", "unabhängige blogs deutschland", "rss feeds deutsch 2026", "smallweb deutsch", "netzarchiv berlin"],
        "adapters": ["smallweb", "marginalia", "wikimedia"],
        "query": "indie blog rss deutsch open source berlin",
        "related": ["best-rss-reader-2026", "smallweb-indie-search-engines", "berlin-dub-techno-tape-archives"],
    },

    # ---- CLUSTER 3: CULTURE, ARCHIVES, 90s ANIME, FASHION & OPEN SCIENCE ----
    {
        "slug": "berlin-dub-techno-tape-archives",
        "title": "Berlin Dub Techno, Tape Loops and Underground Sound Archives",
        "cluster": "culture-science",
        "lang": "en",
        "description": "Deep chord echoes, Basic Channel heritage, analog tape saturation, Bandcamp dub releases and open audio archives from Berlin and beyond.",
        "editorial_md": (
            "From Basic Channel and Chain Reaction in 1990s Berlin to modern cassette-loop and hardware dub studios, dub techno treats space, tape hiss "
            "and filter resonance as primary instruments rather than afterthoughts.\n\n"
            "Browse open Bandcamp tracks, Internet Archive dub sets, sound-design tools and tape sample libraries indexed straight from open audio catalogs."
        ),
        "faq": [
            {"q": "What defines the classic Berlin dub techno sound?", "a": "A minor chord stab routed through a resonant low-pass filter, tape-style modulated delay feedback and dark plate or hall reverb locked to a hypnotic sub-bass pulse."},
        ],
        "keywords": ["berlin dub techno archive", "dub techno tape loops", "basic channel inspired music", "free dub techno samples", "underground techno bandcamp"],
        "adapters": ["bandcamp", "archive_audio", "freesound", "mixcloud"],
        "query": "berlin dub techno tape chord echo",
        "related": ["free-decentsampler-libraries", "internet-archive-free-audio-samples", "buchla-vactrol-low-pass-gate-dsp"],
    },
    {
        "slug": "90s-cyberpunk-anime-megastructures",
        "title": "90s Cyberpunk Anime, Tsutomu Nihei and Megastructure Art",
        "cluster": "culture-science",
        "lang": "en",
        "description": "Visual and architectural deep dive into 1990s cel-animated cyberpunk, Serial Experiments Lain, Blame!, brutalist megastructures and sakuga archives.",
        "editorial_md": (
            "1990s Japanese cyberpunk anime and manga combined hand-inked architectural scale, CRT noise, industrial soundscapes and eerie quietness. "
            "Works like Blame!, Serial Experiments Lain, Ghost in the Shell and Texhnolyze still set the benchmark for megastructure worldbuilding and moody UI aesthetics."
        ),
        "faq": [
            {"q": "Why does 90s cyberpunk anime look so distinct from modern digital anime?", "a": "Physical cel painting, hand-drawn perspective grids, optical camera lighting and analog film grain gave dark urban scenes tactile depth and natural halation."},
        ],
        "keywords": ["90s cyberpunk anime art", "tsutomu nihei megastructure", "serial experiments lain aesthetic", "blame manga architecture", "sakuga archive"],
        "adapters": ["wikimedia", "smallweb", "marginalia", "archive_video"],
        "query": "cyberpunk anime 1990s architecture megastructure sakuga",
        "related": ["archive-fashion-brutalism-editorial", "swiss-bauhaus-grid-editorial-design", "public-domain-museum-art-archives"],
    },
    {
        "slug": "archive-fashion-brutalism-editorial",
        "title": "Archive Fashion, Editorial Print Magazines and Brutalist Design",
        "cluster": "culture-science",
        "lang": "en",
        "description": "Independent print magazines, Berlin editorial culture, archive menswear, brutalist silhouettes and visual research boards without algorithm noise.",
        "editorial_md": (
            "Independent print culture and archive fashion share a strong visual language with brutalist architecture: tactile paper stock, deliberate whitespace, "
            "industrial fabrics and long-form photographic essays rather than disposable fast-fashion feeds."
        ),
        "faq": [
            {"q": "What is archive fashion research?", "a": "Documenting and studying landmark runway collections, textile engineering, pattern cutting and independent print photography from designers across past decades."},
        ],
        "keywords": ["archive fashion editorial", "berlin print magazine design", "brutalist fashion aesthetic", "independent fashion zines"],
        "adapters": ["arena", "wikimedia", "smallweb", "artic"],
        "query": "archive fashion brutalist editorial print magazine",
        "related": ["swiss-bauhaus-grid-editorial-design", "90s-cyberpunk-anime-megastructures", "public-domain-museum-art-archives"],
    },
    {
        "slug": "public-domain-museum-art-archives",
        "title": "Open-Access Museum Collections and Public Domain Art Archives",
        "cluster": "culture-science",
        "lang": "en",
        "description": "High-resolution CC0 museum paintings, architectural prints, photography and NASA space imagery from Art Institute of Chicago, Cleveland Museum and Wikimedia.",
        "editorial_md": (
            "Major museums including the Art Institute of Chicago, the Cleveland Museum of Art, the Rijksmuseum and NASA publish hundreds of thousands of "
            "high-resolution scans under CC0 public domain licenses. Feed indexes these open APIs directly so you can collect and reference artwork cleanly."
        ),
        "faq": [
            {"q": "Can I use CC0 museum scans for album covers or zines?", "a": "Yes. Works explicitly marked CC0 (Public Domain Dedication) can be downloaded, remixed and used in personal or commercial artwork without attribution requirements, though crediting the collection is good practice."},
        ],
        "keywords": ["public domain art high resolution", "cc0 museum archives", "art institute chicago open access", "free vintage prints public domain"],
        "adapters": ["artic", "cleveland_art", "wikimedia", "nasa"],
        "query": "architecture print bauhaus photography public domain",
        "related": ["swiss-bauhaus-grid-editorial-design", "archive-fashion-brutalism-editorial", "internet-archive-free-audio-samples"],
    },
    {
        "slug": "open-source-dsp-audio-papers-arxiv",
        "title": "Recent Audio DSP and Physical Synthesis Papers on arXiv",
        "cluster": "culture-science",
        "lang": "en",
        "description": "Open-access arXiv preprints on differentiable digital signal processing, analog circuit ODE modeling, virtual analog filters and sound synthesis.",
        "editorial_md": (
            "Audio DSP research moves fast across arXiv cs.SD and eess.AS: nonlinear state-space solvers for analog ladder filters, antialiased oscillators, "
            "differentiable waveguide synthesis and real-time neural audio models. This hub tracks direct open-access PDFs and code links."
        ),
        "faq": [
            {"q": "Which arXiv categories publish audio DSP and synthesizer papers?", "a": "Check cs.SD (Sound) and eess.AS (Audio and Speech Processing), alongside DAFx conference proceedings."},
        ],
        "keywords": ["audio dsp arxiv papers", "virtual analog filter modeling pdf", "differentiable dsp synthesis", "real time audio signal processing research"],
        "adapters": ["arxiv", "openlibrary"],
        "query": "virtual analog filter synthesis audio DSP",
        "related": ["physical-modeling-synth-plugins", "buchla-vactrol-low-pass-gate-dsp", "through-zero-fm-synthesizers"],
    },
    {
        "slug": "internet-archive-free-audio-samples",
        "title": "Internet Archive Free Audio, Field Recordings and Tape Vaults",
        "cluster": "culture-science",
        "lang": "en",
        "description": "Direct index into Internet Archive's open audio vaults: vintage cassette tapes, radio broadcasts, field recordings, 78rpm shells and synth experiments.",
        "editorial_md": (
            "The Internet Archive holds one of the largest open collections of historical radio, forgotten cassette labels, experimental synthesizer recordings "
            "and environmental field tapes on earth. Feed's built-in Archive adapter streams and indexes these items without ads or popups."
        ),
        "faq": [
            {"q": "Are all Internet Archive audio files free to sample?", "a": "No. Check each item's license field: many are Public Domain or Creative Commons (CC0/CC-BY), while others are uploaded for archival listening only."},
        ],
        "keywords": ["internet archive free audio samples", "vintage tape archive free", "public domain field recordings", "archive org experimental synth"],
        "adapters": ["archive_audio", "freesound"],
        "query": "tape experimental synthesizer field recording archive",
        "related": ["berlin-dub-techno-tape-archives", "free-creative-commons-sound-effects", "free-decentsampler-libraries"],
    },
    {
        "slug": "free-creative-commons-sound-effects",
        "title": "Creative Commons Field Recordings and Foley Sound Archives",
        "cluster": "culture-science",
        "lang": "en",
        "description": "Royalty-free CC0 and CC-BY sound effects, Berlin street ambiences, industrial metal hits and analog foley recordings for music and sound design.",
        "editorial_md": (
            "Great percussive layers and ambient beds rarely come from overused splice packs. Raw field recordings of trains, metal stairwells, rain on concrete "
            "and vintage mechanical switches bring instant physical grit to techno, film scoring and granular synthesis."
        ),
        "faq": [
            {"q": "What is the cleanest license for sampling field recordings?", "a": "CC0 (Public Domain) requires zero restrictions, while CC-BY allows commercial use as long as you credit the original recordist."},
        ],
        "keywords": ["cc0 field recordings", "free foley sound effects archive", "creative commons sound design samples", "industrial percussion field recording"],
        "adapters": ["freesound", "archive_audio", "wikimedia"],
        "query": "field recording metal industrial ambience foley",
        "related": ["internet-archive-free-audio-samples", "free-decentsampler-libraries", "berlin-dub-techno-tape-archives"],
    },
    {
        "slug": "swiss-bauhaus-grid-editorial-design",
        "title": "Swiss Editorial Typography, Bauhaus Grids and Anti-Skeuomorphic UI",
        "cluster": "culture-science",
        "lang": "en",
        "description": "References on Josef Müller-Brockmann grids, Dieter Rams industrial minimalism, calm hairline interfaces and print-inspired digital tools.",
        "editorial_md": (
            "Most modern software either copies glossy 3D hardware knobs or drowns the viewport in floating shadows and badge spam. "
            "Swiss editorial typography and Bauhaus grid systems prove that 1px hairlines, clear hierarchy, high-contrast paper tones and honest function age far better."
        ),
        "faq": [
            {"q": "What does anti-skeuomorphic audio UI mean?", "a": "Instead of drawing fake wooden side cheeks, virtual screws or brushed-metal textures, the interface presents live waveforms, calibrated scales and direct geometric controls."},
        ],
        "keywords": ["swiss grid editorial design", "anti skeuomorphic ui", "dieter rams software design", "bauhaus typography web", "minimal audio plugin ui"],
        "adapters": ["artic", "cleveland_art", "wikimedia", "smallweb"],
        "query": "swiss typography bauhaus grid editorial design",
        "related": ["archive-fashion-brutalism-editorial", "public-domain-museum-art-archives", "zero-drm-audio-plugins"],
    },

    # ---- CLUSTER 4: SOCIETY, FEMINISM, CARE ECONOMY & MEDIA CRITICISM ----
    {
        "slug": "feminismus-grundlagen-primaertexte-archiv",
        "title": "Feminismus ohne Algorithmus-Lärm: Primärtexte, Geschichte und Care-Ökonomie",
        "cluster": "society",
        "lang": "de",
        "description": "Kuratierter Einstieg in echten, materialistischen und intersektionalen Feminismus: Primärtexte, Care-Arbeit-Studien, historische Archive und Bücher ohne Social-Media-Ragebait.",
        "editorial_md": (
            "Auf TikTok, X und Instagram wird Feminismus seit Jahren fast nur noch über verkürzte Empörungs-Clips und Kulturkampf-Karikaturen verhandelt, "
            "weil Algorithmen Polarisierung statt Verständnis belohnen.\n\n"
            "Wer sich jenseits davon mit den eigentlichen Texten, Daten und historischen Kämpfen beschäftigen will (unbezahlte Care-Arbeit, "
            "ökonomische Unabhängigkeit, körperliche Selbstbestimmung, Intersektionalität, Geschichte der Frauenbewegungen), findet hier direkte "
            "Primärquellen, OpenLibrary-Bücher, offene Archive und wissenschaftliche Studien statt 30-Sekunden-Parolen."
        ),
        "faq": [
            {"q": "Was meint Care-Ökonomie im Feminismus?", "a": "Care-Ökonomie analysiert, wie unsere gesamte Volkswirtschaft auf täglich geleisteter, überwiegend unbezahlter oder unterbezahlter Sorgearbeit (Kinderbetreuung, Pflege, Haushalt) aufbaut."},
            {"q": "Welche Bücher eignen sich als sachlicher Einstieg jenseits von Social-Media-Debatten?", "a": "Klassische und moderne Grundlagentexte sind unter anderem bell hooks ('Feminism Is for Everybody'), Silvia Federici ('Caliban und die Hexe'), Simone de Beauvoir ('Das andere Geschlecht') und Nancy Fraser zur Krise der Sorgearbeit."},
        ],
        "keywords": ["feminismus grundlagen bücher", "care arbeit ökonomie studien", "intersektionaler feminismus primärtexte", "geschichte der frauenbewegung archiv", "materialistischer feminismus"],
        "adapters": ["openlibrary", "wikimedia", "arxiv", "smallweb", "marginalia"],
        "query": "feminism care economy Silvia Federici bell hooks social reproduction",
        "related": ["feminist-economics-care-work-primary-sources", "algorithmic-ragebait-attention-economy-research", "german-indie-web-rss-feeds"],
    },
    {
        "slug": "feminist-economics-care-work-primary-sources",
        "title": "Feminist Economics, Care Work and Primary Literature Archive",
        "cluster": "society",
        "lang": "en",
        "description": "Primary books, open-access research papers and historical archives on feminist economics, unpaid care labor, social reproduction and intersectionality.",
        "editorial_md": (
            "Social media recommendation engines flatten serious feminist thought into shallow culture-war bait. Behind the noise sits a deep, rigorous "
            "tradition of economic analysis, sociology, legal history and philosophy examining unpaid reproductive labor, wage gaps, housing, and institutional power.\n\n"
            "This open index links directly to canonical books on OpenLibrary, peer-reviewed preprints on arXiv and historical women's movement archives."
        ),
        "faq": [
            {"q": "What does feminist economics study?", "a": "It extends standard macroeconomics to measure unpaid domestic and care labor, time-use inequality, social infrastructure and how economic policy affects households unevenly."},
        ],
        "keywords": ["feminist economics primary texts", "unpaid care labor research", "bell hooks reading list", "silvia federici social reproduction", "intersectional feminism archive"],
        "adapters": ["openlibrary", "arxiv", "wikimedia", "archive_audio", "marginalia"],
        "query": "feminist economics unpaid care work social reproduction",
        "related": ["feminismus-grundlagen-primaertexte-archiv", "algorithmic-ragebait-attention-economy-research", "smallweb-indie-search-engines"],
    },
    {
        "slug": "algorithmic-ragebait-attention-economy-research",
        "title": "How Social Media Algorithms Amplify Ragebait (Open Research & Alternatives)",
        "cluster": "society",
        "lang": "en",
        "description": "Open-access arXiv papers, media criticism and technical analyses on engagement-maximizing feeds, polarization and chronological open-web alternatives.",
        "editorial_md": (
            "Ranking feeds by raw watchtime and comment velocity systematically rewards moral outrage, tribal cynicism and bad-faith hot takes over nuanced discussion. "
            "Below are direct open-access studies on algorithmic amplification paired with chronological, user-controlled open-web tools."
        ),
        "faq": [
            {"q": "Why do engagement algorithms promote polarizing opinions?", "a": "High-arousal emotions like anger and indignation trigger faster replies and longer sessions than calm agreement, so pure engagement optimizers disproportionately surface extreme takes."},
        ],
        "keywords": ["social media algorithm polarization study", "attention economy arxiv papers", "escape algorithmic feeds", "chronological web alternatives"],
        "adapters": ["arxiv", "marginalia", "smallweb", "openlibrary"],
        "query": "social media algorithmic amplification polarization outrage",
        "related": ["feminismus-grundlagen-primaertexte-archiv", "best-rss-reader-2026", "smallweb-indie-search-engines", "self-hosted-social-feed-alternatives"],
    },
]


# Curated high-signal anchor entries (guarantee every core hub has rich real resources immediately)
CURATED_ANCHOR_ENTRIES: list[dict] = [
    {
        "slug": "aethel-audio-suite-zero-drm-plugins",
        "title": "Aethel Audio Suite v1.3 (7 Free Zero-DRM C++20 Plugins + Live Browser WASM)",
        "summary": "7 free MIT-friendly native AUv2/VST3/CLAP/LV2 plugins (~250 KB each, zero OpenGL/WebView/DRM) including KARPLUS waveguide synth, GLASS FM, P05 PREP mix-prep, P07 TRANSIENT, P04 BS.1770-4 METER and P01 Liquid-ODE LPG, plus instant WebAssembly auditioning.",
        "source_url": "https://audio.aethelburg.network",
        "adapter": "curated",
        "media_type": "software",
        "author": "Aethel Audio (Berlin)",
        "tags": ["clap", "vst3", "linux-audio", "zero-drm", "dsp", "webassembly"],
        "topic_slugs": [
            "free-clap-plugins-linux",
            "physical-modeling-synth-plugins",
            "through-zero-fm-synthesizers",
            "zero-drm-audio-plugins",
            "lufs-loudness-metering-tools",
            "buchla-vactrol-low-pass-gate-dsp",
            "free-mix-prep-channel-strip",
            "browser-webassembly-synthesizers",
            "swiss-bauhaus-grid-editorial-design",
        ],
    },
    {
        "slug": "aethel-audio-github-v131-release",
        "title": "Aethel Audio Instrument Shell v1.3.1 (C++20 Source & Native Binaries)",
        "summary": "Direct GitHub release of all 7 free Aethel Audio plugins for macOS Universal, Windows x64 and Linux x64 with automated DSP test suites and zero login gates.",
        "source_url": "https://github.com/aethelnet/aethel-instrument-shell/releases/tag/plugin-v1.3.1",
        "adapter": "curated",
        "media_type": "software",
        "author": "aethelnet",
        "tags": ["open-source", "cpp20", "clap", "linux", "dsp"],
        "topic_slugs": ["free-clap-plugins-linux", "zero-drm-audio-plugins", "physical-modeling-synth-plugins"],
    },
    {
        "slug": "bandzerfall-cat01-decentsampler-sfz",
        "title": "BANDZERFALL CAT.01 (Berlin Tape & Resonator DecentSampler / SFZ Library)",
        "summary": "48 kHz / 24-bit stereo WAV tape and physical resonator sample instruments packaged for free DecentSampler and open SFZ v2.",
        "source_url": "https://aethelnet.gumroad.com",
        "adapter": "curated",
        "media_type": "audio",
        "author": "Aethel Audio (Berlin)",
        "tags": ["decentsampler", "sfz", "tape", "dub-techno", "berlin"],
        "topic_slugs": ["free-decentsampler-libraries", "berlin-dub-techno-tape-archives"],
    },
    {
        "slug": "substrate-feed-open-2d-rss-reader",
        "title": "Substrate Feed (AGPL-3.0 Local-First 2D RSS Reader, Sheets & Blind Relay)",
        "summary": "Offline-first 2D reading desk with 24 open-web adapters (Bandcamp, arXiv, Marginalia, Internet Archive, Wikimedia, Lemmy), publishable live sheets and P-256/P-384 E2EE friend rooms.",
        "source_url": "https://feed.aethelburg.network",
        "adapter": "curated",
        "media_type": "software",
        "author": "Niklas Herlyn",
        "tags": ["rss", "local-first", "self-hosted", "pwa", "e2ee", "smallweb"],
        "topic_slugs": [
            "best-rss-reader-2026",
            "self-hosted-social-feed-alternatives",
            "local-first-note-and-reading-apps",
            "offline-first-pwa-tools",
            "e2ee-private-group-sharing",
            "german-indie-web-rss-feeds",
            "swiss-bauhaus-grid-editorial-design",
        ],
    },
    {
        "slug": "surge-xt-open-source-clap-synth",
        "title": "Surge XT (Open-Source Hybrid CLAP/VST3/AU Synthesizer)",
        "summary": "Community-maintained GPLv3 hybrid synthesizer with native Linux CLAP support, wavetable/FM/physical oscillators, extensive modulation matrix and microtuning.",
        "source_url": "https://surge-synthesizer.github.io/",
        "adapter": "curated",
        "media_type": "software",
        "author": "Surge Synth Team",
        "tags": ["clap", "open-source", "linux", "synth"],
        "topic_slugs": ["free-clap-plugins-linux", "zero-drm-audio-plugins", "through-zero-fm-synthesizers"],
    },
    {
        "slug": "cardinal-open-source-modular-rack",
        "title": "Cardinal (Free Open-Source Virtual Modular Rack for Linux/Win/Mac)",
        "summary": "Self-contained GPLv3 modular synthesizer plugin (CLAP/VST3/LV2/Standalone) bundling hundreds of open-source Eurorack modules with zero account requirements.",
        "source_url": "https://github.com/DISTRHO/Cardinal",
        "adapter": "curated",
        "media_type": "software",
        "author": "DISTRHO",
        "tags": ["modular", "linux", "clap", "open-source"],
        "topic_slugs": ["linux-modular-synth-software", "free-clap-plugins-linux", "zero-drm-audio-plugins"],
    },
    {
        "slug": "airwindows-consolidated-mit-plugins",
        "title": "Airwindows Consolidated (MIT-Licensed DSP Effects & Tape Saturation)",
        "summary": "Chris Johnson's massive library of zero-bloat MIT-licensed analog console, tape, reverb and dynamics algorithms packaged in a single native CLAP/VST3/AU wrapper.",
        "source_url": "https://www.airwindows.com/",
        "adapter": "curated",
        "media_type": "software",
        "author": "Chris Johnson",
        "tags": ["dsp", "open-source", "zero-drm", "tape", "clap"],
        "topic_slugs": ["zero-drm-audio-plugins", "free-clap-plugins-linux", "free-mix-prep-channel-strip"],
    },
    {
        "slug": "sfizz-open-source-sfz-sampler",
        "title": "sfizz (Open-Source SFZ v2 Sampler Engine & CLAP/LV2/VST3 Plugin)",
        "summary": "Cross-platform BSD-2-Clause SFZ parser and audio plugin allowing Linux, macOS and Windows producers to load open sample libraries cleanly.",
        "source_url": "https://sfztools.github.io/sfizz/",
        "adapter": "curated",
        "media_type": "software",
        "author": "SFZTools",
        "tags": ["sfz", "sampler", "open-source", "linux"],
        "topic_slugs": ["free-decentsampler-libraries", "zero-drm-audio-plugins"],
    },
    {
        "slug": "marginalia-search-smallweb-index",
        "title": "Marginalia Search (Independent Non-Commercial Web Search Engine)",
        "summary": "Open-source search engine prioritizing text-heavy, handmade personal websites and technical blogs while downranking ad-laden SEO farms.",
        "source_url": "https://search.marginalia.nu/",
        "adapter": "curated",
        "media_type": "article",
        "author": "Viktor Lofgren",
        "tags": ["smallweb", "search", "open-source", "indieweb"],
        "topic_slugs": ["smallweb-indie-search-engines", "best-rss-reader-2026", "german-indie-web-rss-feeds"],
    },
    {
        "slug": "miniflux-minimalist-rss-reader",
        "title": "Miniflux (Minimalist Self-Hosted Go RSS & Atom Reader)",
        "summary": "Fast, opinionated open-source RSS reader built in Go and PostgreSQL with keyboard shortcuts, full-text fetching and zero tracking.",
        "source_url": "https://miniflux.app/",
        "adapter": "curated",
        "media_type": "software",
        "author": "Frederic Guillot",
        "tags": ["rss", "self-hosted", "open-source"],
        "topic_slugs": ["best-rss-reader-2026", "self-hosted-social-feed-alternatives", "rss-feed-discovery-and-atom-guide"],
    },
    {
        "slug": "gotosocial-lightweight-activitypub",
        "title": "GoToSocial (Lightweight Self-Hosted ActivityPub Server)",
        "summary": "Single-binary Go ActivityPub server consuming a fraction of Mastodon's RAM so individuals can run independent federated accounts on their own domain.",
        "source_url": "https://gotosocial.org/",
        "adapter": "curated",
        "media_type": "software",
        "author": "GoToSocial Team",
        "tags": ["activitypub", "self-hosted", "fediverse", "open-source"],
        "topic_slugs": ["self-hosted-social-feed-alternatives", "e2ee-private-group-sharing"],
    },
    {
        "slug": "julius-o-smith-physical-audio-signal-processing",
        "title": "Physical Audio Signal Processing (Julius O. Smith III, CCRMA Stanford)",
        "summary": "Canonical free online textbook covering digital waveguides, Karplus-Strong plucked strings, dispersion filters, bowed strings and modal synthesis.",
        "source_url": "https://ccrma.stanford.edu/~jos/pasp/",
        "adapter": "curated",
        "media_type": "book",
        "author": "Julius O. Smith III",
        "tags": ["dsp", "waveguide", "karplus-strong", "physical-modeling"],
        "topic_slugs": ["physical-modeling-synth-plugins", "open-source-dsp-audio-papers-arxiv"],
    },
    {
        "slug": "artic-open-access-cc0-collection",
        "title": "Art Institute of Chicago Open Access CC0 Collection",
        "summary": "Tens of thousands of high-resolution public-domain paintings, architectural drawings, posters and prints free to explore and reuse under CC0.",
        "source_url": "https://www.artic.edu/open-access/public-domain-images",
        "adapter": "artic",
        "media_type": "image",
        "author": "Art Institute of Chicago",
        "tags": ["public-domain", "cc0", "art", "archive"],
        "topic_slugs": ["public-domain-museum-art-archives", "swiss-bauhaus-grid-editorial-design", "archive-fashion-brutalism-editorial"],
    },
    {
        "slug": "internet-archive-audio-community-vault",
        "title": "Internet Archive Open Audio & Experimental Sound Collections",
        "summary": "Millions of free downloadable recordings spanning historical radio, netlabels, dub sessions, cassette compilations and public-domain field audio.",
        "source_url": "https://archive.org/details/audio",
        "adapter": "archive_audio",
        "media_type": "audio",
        "author": "Internet Archive",
        "tags": ["archive", "audio", "samples", "field-recording"],
        "topic_slugs": ["internet-archive-free-audio-samples", "berlin-dub-techno-tape-archives", "free-creative-commons-sound-effects"],
    },
    {
        "slug": "bell-hooks-feminism-is-for-everybody",
        "title": "Feminism Is for Everybody: Passionate Politics (bell hooks, OpenLibrary)",
        "summary": "Clear, accessible primary introduction to feminism as a movement to end sexism, exploitation and oppression rather than shallow identity posturing.",
        "source_url": "https://openlibrary.org/search?q=Feminism+Is+for+Everybody+bell+hooks",
        "adapter": "openlibrary",
        "media_type": "book",
        "author": "bell hooks",
        "tags": ["feminismus", "feminism", "books", "primary-source"],
        "topic_slugs": ["feminismus-grundlagen-primaertexte-archiv", "feminist-economics-care-work-primary-sources"],
    },
    {
        "slug": "silvia-federici-caliban-and-the-witch",
        "title": "Caliban and the Witch: Women, the Body and Primitive Accumulation (Silvia Federici)",
        "summary": "Landmark historical study connecting the transition to capitalism, unpaid reproductive labor and the systematic disciplining of women's work and autonomy.",
        "source_url": "https://openlibrary.org/search?q=Caliban+and+the+Witch+Silvia+Federici",
        "adapter": "openlibrary",
        "media_type": "book",
        "author": "Silvia Federici",
        "tags": ["care-economy", "feminismus", "history", "primary-source"],
        "topic_slugs": ["feminismus-grundlagen-primaertexte-archiv", "feminist-economics-care-work-primary-sources"],
    },
    {
        "slug": "simone-de-beauvoir-the-second-sex",
        "title": "The Second Sex / Das andere Geschlecht (Simone de Beauvoir, Primary Archive)",
        "summary": "Foundational 1949 philosophical and historical analysis of how gender roles are socially constructed rather than biologically predetermined.",
        "source_url": "https://openlibrary.org/search?q=The+Second+Sex+Simone+de+Beauvoir",
        "adapter": "openlibrary",
        "media_type": "book",
        "author": "Simone de Beauvoir",
        "tags": ["feminismus", "philosophy", "classic", "primary-source"],
        "topic_slugs": ["feminismus-grundlagen-primaertexte-archiv", "feminist-economics-care-work-primary-sources"],
    },
    {
        "slug": "digitales-deutsches-frauenarchiv-ddf",
        "title": "Digitales Deutsches Frauenarchiv (DDF | Open Historical Archive)",
        "summary": "Publicly accessible German archival portal documenting over 150 years of women's movements, primary documents, biographies and historical essays.",
        "source_url": "https://www.digitales-deutsches-frauenarchiv.de/",
        "adapter": "curated",
        "media_type": "article",
        "author": "DDF Berlin",
        "tags": ["feminismus", "archiv", "geschichte", "deutsch"],
        "topic_slugs": ["feminismus-grundlagen-primaertexte-archiv", "german-indie-web-rss-feeds"],
    },
    {
        "slug": "milli-et-al-engagement-algorithms-outrage",
        "title": "Engagement, User Satisfaction, and the Amplification of Divisive Content on Social Media (arXiv)",
        "summary": "Empirical study measuring how engagement-based ranking algorithms systematically amplify out-group animosity and partisan outrage compared to chronological feeds.",
        "source_url": "https://arxiv.org/abs/2305.16941",
        "adapter": "arxiv",
        "media_type": "paper",
        "author": "Smitha Milli et al.",
        "tags": ["algorithms", "polarization", "arxiv", "media-criticism"],
        "topic_slugs": ["algorithmic-ragebait-attention-economy-research", "best-rss-reader-2026"],
    },
]


def _http_get_text(url: str, timeout: float = 8.0) -> str:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Mozilla/5.0 (compatible; FeedSeoScout/1.0; +https://feed.aethelburg.network)"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def discover_google_autocomplete(seeds: list[str], *, lang: str = "en") -> dict[str, list[str]]:
    """Zero-cost Google Autocomplete keyword expansion (no API key needed)."""
    mods = ["free", "open source", "linux", "2026", "alternative", "best"] if lang == "en" else ["kostenlos", "open source", "2026", "alternative", "ohne"]
    results: dict[str, list[str]] = {}
    for seed in seeds:
        found: list[str] = []
        queries = [seed] + [f"{seed} {m}" for m in mods[:4]] + [f"{m} {seed}" for m in mods[:2]]
        for q in queries:
            url = f"https://suggestqueries.google.com/complete/search?client=firefox&hl={urllib.parse.quote(lang)}&q={urllib.parse.quote(q)}"
            try:
                arr = json.loads(_http_get_text(url, timeout=5.0))
                if isinstance(arr, list) and len(arr) > 1 and isinstance(arr[1], list):
                    for s in arr[1]:
                        clean = str(s).strip()
                        if clean and clean.lower() not in {x.lower() for x in found}:
                            found.append(clean)
            except Exception:
                continue
        results[seed] = found[:25]
    return results


def fetch_daily_trends(geos: tuple[str, ...] = ("DE", "US"), max_items: int = 12) -> list[dict]:
    """Fetch free rising daily trends from Google Trends RSS + Wikimedia Top-Read fallback."""
    out: list[dict] = []
    seen: set[str] = set()

    # 1. Google Trends RSS (DE + US)
    for geo in geos:
        url = f"https://trends.google.com/trending/rss?geo={geo}"
        try:
            xml_txt = _http_get_text(url, timeout=7.0)
            root = ET.fromstring(xml_txt)
            for item in root.findall(".//item"):
                title = (item.findtext("title") or "").strip()
                desc = (item.findtext("description") or "").strip()
                slug = slugify(title)
                if not title or len(title) < 3 or slug in seen:
                    continue
                seen.add(slug)
                out.append({"title": title, "desc": desc, "geo": geo, "lang": "de" if geo == "DE" else "en", "source": "google-trends"})
                if len(out) >= max_items:
                    break
        except Exception:
            continue

    # 2. Wikimedia Top-Read Wikipedia articles (yesterday UTC, super clean signal!)
    if len(out) < max_items:
        yday = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=1)
        skip_prefixes = ("Main_Page", "Hauptseite", "Special:", "Spezial:", "Wikipedia:", "Portal:", "File:", "Datei:")
        for proj, lang in (("de.wikipedia", "de"), ("en.wikipedia", "en")):
            url = f"https://wikimedia.org/api/rest_v1/metrics/pageviews/top/{proj}/all-access/{yday.year}/{yday.month:02d}/{yday.day:02d}"
            try:
                data = json.loads(_http_get_text(url, timeout=7.0))
                arts = (data.get("items") or [{}])[0].get("articles") or []
                for art in arts[:40]:
                    raw_t = str(art.get("article") or "")
                    if not raw_t or any(raw_t.startswith(p) for p in skip_prefixes):
                        continue
                    title = raw_t.replace("_", " ").strip()
                    slug = slugify(title)
                    if len(title) < 4 or slug in seen:
                        continue
                    seen.add(slug)
                    out.append({"title": title, "desc": f"Trending open-web topic ({art.get('views', 0)} daily Wikipedia views)", "geo": lang.upper(), "lang": lang, "source": "wikimedia-top"})
                    if len(out) >= max_items:
                        break
            except Exception:
                continue
    return out[:max_items]


def _card_to_seo_entry(card: dict, topic_slug: str) -> dict | None:
    title = str(card.get("title") or "").strip()
    if not title or len(title) < 4:
        return None
    links = card.get("outgoingLinks") if isinstance(card.get("outgoingLinks"), list) else []
    src_url = str(card.get("url") or card.get("sourceUrl") or "").strip()
    if not src_url and links:
        for lnk in links:
            if isinstance(lnk, dict) and str(lnk.get("url") or "").startswith("http"):
                src_url = str(lnk["url"]).strip()
                break
    fmt = str(card.get("format") or card.get("type") or "article").lower()
    mtype = {
        "audio": "audio",
        "video": "video",
        "paper": "paper",
        "book": "book",
        "image": "image",
        "photo": "image",
    }.get(fmt, "article")
    summary = str(card.get("body") or card.get("excerpt") or card.get("summary") or "").strip()
    tags = [str(t) for t in (card.get("tags") or []) if isinstance(t, str)]
    return {
        "title": title,
        "summary": summary or f"{title} via {card.get('sourceLabel') or card.get('adapter') or 'open web'}",
        "source_url": src_url,
        "adapter": str(card.get("adapter") or card.get("source") or "open-web"),
        "media_type": mtype,
        "author": str(card.get("author") or card.get("sourceLabel") or ""),
        "image_url": str(card.get("image") or card.get("thumb") or ""),
        "tags": tags[:10],
        "topic_slugs": [topic_slug],
    }


def enrich_topic_from_adapters(seo: SeoIndexStore, topic: dict, *, limit_per_adapter: int = 3) -> int:
    rules = seo.list_blacklist()
    adapters = topic.get("adapters") or ["smallweb", "marginalia", "wikimedia"]
    query = topic.get("query") or topic.get("title") or ""
    if not query:
        return 0
    try:
        res = feed_server.query_source_adapters(
            adapters,
            query,
            tags=topic.get("keywords") or [],
            limit_per_adapter=limit_per_adapter,
            allow_local_test=False,
        )
    except Exception:
        return 0
    cards = res.get("cards") if isinstance(res, dict) else []
    added = 0
    for c in cards or []:
        if not isinstance(c, dict):
            continue
        ent = _card_to_seo_entry(c, topic["slug"])
        if not ent:
            continue
        blocked, _ = seo.is_blacklisted(
            text=f"{ent['title']} {ent['summary']} {' '.join(ent['tags'])}",
            urls=[ent["source_url"]] if ent.get("source_url") else [],
            rules=rules,
        )
        if blocked:
            continue
        if seo.upsert_entry(ent):
            added += 1
    return added


def seed_core_hubs(seo: SeoIndexStore, *, enrich: bool = False, limit_per_adapter: int = 3) -> dict:
    rules = seo.list_blacklist()
    seeded_topics = 0
    seeded_entries = 0
    enriched_entries = 0

    for t in CORE_TOPICS:
        blocked, _ = seo.is_blacklisted(
            text=f"{t['title']} {t['description']} {' '.join(t.get('keywords') or [])}",
            topic_slug=t["slug"],
            rules=rules,
        )
        if blocked:
            continue
        seo.upsert_topic(t)
        seeded_topics += 1
        if enrich:
            enriched_entries += enrich_topic_from_adapters(seo, t, limit_per_adapter=limit_per_adapter)

    for e in CURATED_ANCHOR_ENTRIES:
        blocked, _ = seo.is_blacklisted(
            text=f"{e['title']} {e['summary']} {' '.join(e.get('tags') or [])}",
            urls=[e["source_url"]] if e.get("source_url") else [],
            rules=rules,
        )
        if blocked:
            continue
        if seo.upsert_entry(e):
            seeded_entries += 1

    return {"topics": seeded_topics, "anchor_entries": seeded_entries, "adapter_entries": enriched_entries}


def harvest_live_trends(seo: SeoIndexStore, *, limit: int = 8, min_cards: int = 2) -> dict:
    rules = seo.list_blacklist()
    trends = fetch_daily_trends(max_items=limit * 3)
    created_topics = 0
    created_entries = 0
    skipped_thin = 0
    for tr in trends:
        if created_topics >= limit:
            break
        title = tr["title"]
        slug = f"trend-{slugify(title, max_len=56)}"
        blocked, _ = seo.is_blacklisted(text=f"{title} {tr.get('desc', '')}", topic_slug=slug, rules=rules)
        if blocked:
            continue
        # Anti-thin-content gate: query open-web adapters FIRST and only publish trends with real cards!
        try:
            res = feed_server.query_source_adapters(
                ["wikimedia", "smallweb", "marginalia", "arxiv"],
                title,
                tags=[title.lower()],
                limit_per_adapter=2,
                allow_local_test=False,
            )
        except Exception:
            res = {}
        raw_cards = res.get("cards") if isinstance(res, dict) else []
        valid_entries: list[dict] = []
        for c in raw_cards or []:
            if not isinstance(c, dict):
                continue
            ent = _card_to_seo_entry(c, slug)
            if not ent:
                continue
            c_blk, _ = seo.is_blacklisted(
                text=f"{ent['title']} {ent['summary']} {' '.join(ent['tags'])}",
                urls=[ent["source_url"]] if ent.get("source_url") else [],
                rules=rules,
            )
            if not c_blk:
                valid_entries.append(ent)
        if len(valid_entries) < min_cards:
            skipped_thin += 1
            continue

        lang = tr.get("lang") or "en"
        if lang == "de":
            editorial = (
                f"Aktuelles Trend-Thema auf Feed ({tr['geo']}): **{title}**.\n\n"
                f"Statt reiner Clickbait-Artikel bündelt dieser offene Themen-Hub direkte Quellen aus freien Enzyklopädien, "
                f"unabhängigen Blogs, Archiven und Fachdatenbanken."
            )
            desc = f"Aktuelle offene Quellen, Hintergründe und unabhängige Artikel zu {title} im Feed Open Index."
        else:
            editorial = (
                f"Rising open-web topic indexed on Feed ({tr['geo']}): **{title}**.\n\n"
                f"Rather than repeating ad-farm summaries, this hub gathers primary encyclopedic entries, independent blogs, "
                f"open archives and research links around {title}."
            )
            desc = f"Independent open-web sources, background articles and archive cards on {title} via Feed."
        topic_obj = {
            "slug": slug,
            "title": f"{title} (Open Web & Archive Index)",
            "cluster": "trends",
            "lang": lang,
            "description": desc,
            "editorial_md": editorial,
            "faq": [],
            "keywords": [title.lower(), f"{title.lower()} open web", f"{title.lower()} archive"],
            "adapters": ["wikimedia", "smallweb", "marginalia", "arxiv"],
            "query": title,
            "related": ["smallweb-indie-search-engines", "best-rss-reader-2026"],
            "is_trend": True,
        }
        seo.upsert_topic(topic_obj)
        created_topics += 1
        for ent in valid_entries:
            if seo.upsert_entry(ent):
                created_entries += 1
    return {"trends_added": created_topics, "trend_entries": created_entries, "skipped_thin": skipped_thin}


def ping_indexnow(seo: SeoIndexStore) -> dict:
    """Notify IndexNow (Bing, DuckDuckGo, Brave, Yandex) of all non-blacklisted public URLs."""
    key = seo.get_indexnow_key()
    if not key:
        return {"ok": False, "error": "No IndexNow key configured"}
    _, _, xml_bytes, _ = seo.render_sitemap_xml()
    root = ET.fromstring(xml_bytes)
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    urls = [el.text.strip() for el in root.findall(".//s:loc", ns) if el.text and el.text.strip()][:500]
    if not urls:
        return {"ok": False, "error": "No URLs in sitemap"}
    host = urllib.parse.urlparse(seo.public_origin).netloc
    payload = {
        "host": host,
        "key": key,
        "keyLocation": f"{seo.public_origin}/{key}.txt",
        "urlList": urls,
    }
    req = urllib.request.Request(
        "https://api.indexnow.org/indexnow",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10.0) as resp:
            return {"ok": resp.status in (200, 202), "status": resp.status, "submitted": len(urls)}
    except Exception as exc:
        return {"ok": False, "error": str(exc), "submitted": len(urls)}


def main() -> None:
    ap = argparse.ArgumentParser(description="Substrate Feed — Zero-Cost Keyword Scout & Open-Index Seeder")
    ap.add_argument("--db", default=str(feed_server.DEFAULT_SOCIAL_DB), help="Path to Feed SQLite DB")
    ap.add_argument("--public-origin", default=DEFAULT_PUBLIC_ORIGIN, help="Canonical site origin")
    ap.add_argument("--seed-core", action="store_true", help="Seed all 26 core topic hubs + curated anchor entries")
    ap.add_argument("--enrich", action="store_true", help="Also query Feed's 24 open-web adapters to populate fresh cards")
    ap.add_argument("--limit-per-adapter", type=int, default=2, help="Cards per adapter during --enrich (default 2)")
    ap.add_argument("--trends", action="store_true", help="Harvest live DE/US trends + open-web cards (blacklist-filtered)")
    ap.add_argument("--trend-limit", type=int, default=8, help="Max live trends to publish (default 8)")
    ap.add_argument("--keywords", nargs="+", default=[], help="Run zero-cost Google Autocomplete expansion on seed phrases")
    ap.add_argument("--lang", default="en", choices=["en", "de"], help="Language for --keywords autocomplete")
    ap.add_argument("--ping-indexnow", action="store_true", help="Submit sitemap URLs to IndexNow (Bing/DDG/Brave/Yandex)")
    args = ap.parse_args()

    seo = SeoIndexStore(Path(args.db), public_origin=args.public_origin)
    report: dict = {"ok": True, "db": args.db}

    if args.keywords:
        report["keywords"] = discover_google_autocomplete(args.keywords, lang=args.lang)
    if args.seed_core:
        report["seed"] = seed_core_hubs(seo, enrich=args.enrich, limit_per_adapter=args.limit_per_adapter)
    if args.trends:
        report["trends"] = harvest_live_trends(seo, limit=args.trend_limit)
    if args.ping_indexnow:
        report["indexnow"] = ping_indexnow(seo)

    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
