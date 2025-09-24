
Kai Chat - Local Offline Web App
--------------------------------
What you get:
- Offline user registration / login stored locally in SQLite.
- CEO_EMAIL in .env (default ceo@kai.local). If you register/login with that email, you have effectively unlimited coins and free VIP.
- Rooms, peer-to-peer WebRTC audio via simple WebSocket signaling.
- Coins (1 PKR = 1 coin) purchase endpoint (mock, offline).
- Entry effects and generated entry sound (no copyrighted audio).
- Kai-inspired theme (colors) only — NO copyrighted images or direct use of the Kung Fu Panda character.

How to run:
1. Unzip or extract the package.
2. Install Node: v16+
3. cd kai-chat
4. npm install
5. npm start
6. Open http://localhost:3000 in multiple browser windows (or devices).
7. Register users (use ceo@kai.local to create CEO with unlimited coins).

Important notes & legal:
- I cannot include copyrighted images or assets of the DreamWorks character "Kai". This code uses a kai-inspired color theme and the name "Kai Chat". If you want to use official artwork, obtain the license/permission and replace assets yourself.
- This app is for local/offline use and demo purposes. For production you'd need secure authentication, HTTPS, TURN server for reliable WebRTC, payment gateway integration for real purchases, and security hardening.
