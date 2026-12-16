# Cowboy Highway Rider

Game 3D santai untuk HP dan komputer: berkuda di jalan raya saat subuh sekitar pukul 04.00, menyalip kendaraan yang lebih lambat, dan menikmati suasana serta musiknya. Langit masih biru tua dengan bintang dan bulan sabit, cahaya fajar baru muncul di balik bukit, lampu jalan dan lampu kendaraan menyala, kunang-kunang beterbangan. Semua suara dibuat langsung di browser (Web Audio), semua tampilan dibuat dengan three.js.

## Cara menjalankan

- Buka `index.html` di browser. Tidak perlu instalasi. Perlu internet, karena three.js dimuat dari CDN.
- Untuk dipasang online, unggah seluruh folder ini ke hosting statis mana pun (GitHub Pages, Netlify, dan sebagainya).
- Untuk mengembangkan, jalankan server lokal di folder ini (misalnya `npx serve` atau Live Server di VS Code), lalu ubah file `js/` dan muat ulang halaman.

Kontrol: tahan sisi kiri atau kanan layar untuk menggeser kuda. Di komputer pakai A dan D atau tombol panah.

## Isi folder

| File | Isi |
| --- | --- |
| `index.html` | Halaman dan elemen tampilan (HUD, menu, hitung mundur) |
| `css/style.css` | Gaya HUD dan menu |
| `js/boot.js` | Memuat three.js dari CDN, lalu menjalankan file `js/` di bawah ini secara berurutan |
| `js/vendor.js` | Add-on three.js yang dipakai (pemuat model, bloom, dan lain-lain) |
| `js/config.js` | Semua angka penyetelan: kecepatan, lalu lintas, kamera, kualitas, palet warna (`PALETTE`, di sini suasana subuh diatur) |
| `js/assets.js` | Tekstur prosedural, alat bantu geometri, pemuat model kuda |
| `js/world.js` | Renderer, langit, jalan, pepohonan, cahaya, kabut, efek blur kecepatan |
| `js/effects.js` | Angin, dedaunan, burung, balon, efek tabrakan |
| `js/player.js` | Koboi dan kuda, animasi lari, kemudi |
| `js/crash.js` | Fisika tabrakan: kuda jatuh, koboi dan topinya terlempar |
| `js/traffic.js` | Kendaraan dan pembuatan lalu lintas yang selalu menyisakan jalan lewat |
| `js/sound.js` | Seluruh audio: musik pelan subuh, jangkrik, burung dan ayam jantan dari kejauhan, derap kuda (tapal, kuku, gema), napas, dengusan, ringkik, mesin kendaraan, tabrakan |
| `js/hud.js` | Pembaca HUD, toast, kilatan layar |
| `js/state.js` | Mesin status: mulai, main, jeda, hitung mundur, tabrakan, game over |
| `js/loop.js` | Kamera, kualitas otomatis, loop utama, start-up |
| `assets/Horse.glb` | Model kuda |

File di `js/` berbagi satu lingkup, seperti satu file panjang yang dipotong per bagian, jadi urutan di `js/boot.js` penting. Angka yang ingin diubah (misalnya kecepatan awal) ada di `js/config.js`.

## Kredit

Model kuda oleh mirada (ro.me), dari contoh three.js.
