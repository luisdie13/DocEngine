const express = require('express');
const path = require('path');
const cors = require('cors');

const app = express();
const PORT = process.env.FRONTEND_PORT || process.env.PORT || 3000;

app.use(cors());
app.use(express.static(path.join(__dirname, 'src/frontend')));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'src/frontend/index.html'));
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'src/frontend/index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`
╔════════════════════════════════╗
║   DocEngine-X Frontend Server  ║
║        Port: ${PORT}           ║
╚════════════════════════════════╝
    `);
    console.log(`Open your browser at http://localhost:${PORT}`);
});
