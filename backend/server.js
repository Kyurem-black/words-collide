// backend/server.js

require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const checkWord = require('check-word');
const words = checkWord('en');
const { Groq } = require('groq-sdk');

const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
const aiApprovedWords = new Set();

const app = express();
const server = http.createServer(app);

// Using check-word instead of dictionarySet

const io = new Server(server, {
  cors: {
    origin: "*", 
    methods: ["GET", "POST"],
  },
});

// NEW: Add a healthcheck route for Railway
app.get('/', (req, res) => {
  res.status(200).send('Words Collide backend is running!');
});

const games = {};

// ... (The rest of your server.js code remains exactly the same) ...

// --- Constants ---
const ROUND_DURATION = 120;
const VOWELS = 'AEIOU';
const CONSONANTS = 'BCDFGHJKLMNPQRSTVWXYZ';
const COMMON_WORDS = new Set(['the', 'and', 'for', 'you', 'are', 'with', 'was', 'not', 'but', 'from']);

// --- Helper Functions ---
const generateGameCode = () => {
    let code = '';
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    for (let i = 0; i < 4; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return games[code] ? generateGameCode() : code;
};
const generateLetters = () => {
    let letters = [];
    for (let i = 0; i < 8; i++) {
        letters.push(VOWELS[Math.floor(Math.random() * VOWELS.length)]);
    }
    for (let i = 0; i < 12; i++) {
        letters.push(CONSONANTS[Math.floor(Math.random() * CONSONANTS.length)]);
    }
    return letters.sort(() => 0.5 - Math.random());
};
const calculateScore = (word) => {
    if (word.length >= 5) return 20;
    if (word.length === 4) return 15;
    if (word.length === 3) return 10;
    return 0;
};
const canFormWord = (word, letters) => {
    const letterCounts = {};
    for (const letter of letters) {
        letterCounts[letter] = (letterCounts[letter] || 0) + 1;
    }
    for (const char of word.toUpperCase()) {
        if (!letterCounts[char]) return false;
        letterCounts[char]--;
    }
    return true;
};
const getGameStateForClient = (game) => {
    if (!game) return null;
    return {
        gameCode: game.gameCode,
        players: game.players,
        status: game.status,
        round: game.round,
        letters: game.letters,
        timer: game.timer,
        roundWinner: game.roundWinner,
        gameWinner: game.gameWinner,
    };
};

// --- Game Logic ---
const startRound = (gameCode) => {
    const game = games[gameCode];
    if (!game) return;

    if (game.intervalId) clearInterval(game.intervalId);

    game.status = 'playing';
    game.letters = generateLetters();
    game.round++;
    game.timer = ROUND_DURATION;
    game.submittedWords = {};
    game.players.forEach(p => {
        p.submittedWords = [];
        p.rejectedWords = [];
        p.appealedWords = [];
        p.roundScore = 0;
        p.ready = false;
        p.wantsToPlayAgain = false;
    });
    
    io.to(gameCode).emit('gameUpdate', getGameStateForClient(game));

    game.intervalId = setInterval(() => {
        if (game.timer > 0) {
            game.timer--;
            io.to(gameCode).emit('timerTick', game.timer);
        } else {
            endRound(gameCode);
        }
    }, 1000);
};

const endRound = (gameCode) => {
    const game = games[gameCode];
    if (!game || game.status !== 'playing') return;

    clearInterval(game.intervalId);
    game.intervalId = null;
    game.status = 'round-end';
    
    const roundSubmissions = {};
    game.players.forEach(player => {
        player.submittedWords.forEach(word => {
            if (!roundSubmissions[word]) roundSubmissions[word] = [];
            roundSubmissions[word].push(player.id);
        });
    });

    game.players.forEach(player => {
        player.roundScore = 0;
        player.submittedWords.forEach(word => {
            if (roundSubmissions[word].length === 1) {
                player.roundScore += calculateScore(word);
            }
        });
        player.totalScore += player.roundScore;
    });

    const [p1, p2] = game.players;
    if (p1.roundScore > p2.roundScore) {
        p1.roundsWon++;
        game.roundWinner = p1.name;
    } else if (p2.roundScore > p1.roundScore) {
        p2.roundsWon++;
        game.roundWinner = p2.name;
    } else {
        game.roundWinner = 'Tie';
    }

    if (p1.roundsWon >= 2 || p2.roundsWon >= 2) {
        game.status = 'game-over';
        game.gameWinner = p1.roundsWon > p2.roundsWon ? p1.name : p2.name;
    }

    io.to(gameCode).emit('gameUpdate', getGameStateForClient(game));
};

// --- Player Object ---
const createPlayer = (id, name) => ({
    id,
    name,
    totalScore: 0,
    roundScore: 0,
    roundsWon: 0,
    submittedWords: [],
    rejectedWords: [],
    appealedWords: [],
    ready: false,
    wantsToPlayAgain: false,
});


// --- Socket Listeners ---
io.on('connection', (socket) => {
    socket.on('createGame', (playerName) => {
        const gameCode = generateGameCode();
        games[gameCode] = {
            gameCode,
            players: [createPlayer(socket.id, playerName)],
            status: 'waiting',
            round: 0,
            letters: [],
            intervalId: null,
        };
        socket.join(gameCode);
        socket.emit('gameCreated', getGameStateForClient(games[gameCode]));
    });

    socket.on('joinGame', ({ gameCode, playerName }) => {
        const game = games[gameCode];
        if (!game) return socket.emit('error', 'Game not found.');
        if (game.players.length >= 2) return socket.emit('error', 'Game is full.');
        
        game.players.push(createPlayer(socket.id, playerName));
        socket.join(gameCode);
        
        startRound(gameCode);
    });

    socket.on('submitWord', ({ gameCode, word }) => {
        const game = games[gameCode];
        const player = game?.players.find(p => p.id === socket.id);

        if (!game || !player || game.status !== 'playing') return;

        word = word.toLowerCase().trim();

        if (word.length < 3) return socket.emit('invalidWord', 'Word must be at least 3 letters long.');
        if (COMMON_WORDS.has(word)) return socket.emit('invalidWord', 'That is a common word.');
        if (!canFormWord(word, game.letters)) return socket.emit('invalidWord', 'Word contains unavailable letters.');
        if (player.submittedWords.includes(word)) return socket.emit('invalidWord', 'You already submitted that word.');
        
        if (!words.check(word) && !aiApprovedWords.has(word)) {
            if (!player.rejectedWords.includes(word)) {
                player.rejectedWords.push(word);
            }
            return socket.emit('invalidWord', `'${word.toUpperCase()}' is not in the standard dictionary.`);
        }

        player.submittedWords.push(word);
        socket.emit('wordValidated', word);
        io.to(gameCode).emit('gameUpdate', getGameStateForClient(game));
    });

    socket.on('appealWord', async ({ gameCode, word }) => {
        const game = games[gameCode];
        const player = game?.players.find(p => p.id === socket.id);
        if (!game || !player || game.status !== 'round-end') return;

        word = word.toLowerCase().trim();
        if (player.appealedWords.includes(word)) return;
        player.appealedWords.push(word);
        
        // Optimistic UI could be handled on frontend, here we emit a loading event if needed
        socket.emit('appealStarted', { word });

        try {
            const completion = await groq.chat.completions.create({
                messages: [
                    {
                        role: 'system',
                        content: 'You are an expert Scrabble referee. Determine if the given word is a valid English word. Respond ONLY with YES or NO. No punctuation or explanations.'
                    },
                    {
                        role: 'user',
                        content: `Is '${word}' a valid English word?`
                    }
                ],
                model: 'llama3-8b-8192',
                temperature: 0.1,
            });
            const answer = completion.choices[0]?.message?.content?.trim().toUpperCase();
            
            if (answer === 'YES' || answer.includes('YES')) {
                aiApprovedWords.add(word);
                
                // Add points
                const points = calculateScore(word);
                player.roundScore += points;
                player.totalScore += points;
                
                // Remove from rejected, add to submitted
                player.rejectedWords = player.rejectedWords.filter(w => w !== word);
                player.submittedWords.push(word);
                
                // Update visually if roundWinner changed
                const [p1, p2] = game.players;
                if (p1.roundScore > p2.roundScore) game.roundWinner = p1.name;
                else if (p2.roundScore > p1.roundScore) game.roundWinner = p2.name;
                else game.roundWinner = 'Tie';
                
                socket.emit('appealResult', { word, success: true, points });
                io.to(gameCode).emit('gameUpdate', getGameStateForClient(game));
            } else {
                socket.emit('appealResult', { word, success: false });
            }
        } catch (error) {
            console.error('Groq API Error:', error);
            socket.emit('appealResult', { word, success: false, error: 'AI validation failed.' });
        }
    });

    socket.on('playerReady', (gameCode) => {
        const game = games[gameCode];
        const player = game?.players.find(p => p.id === socket.id);
        if (!game || !player || game.status !== 'round-end') return;

        player.ready = true;
        io.to(gameCode).emit('gameUpdate', getGameStateForClient(game));

        if (game.players.length === 2 && game.players.every(p => p.ready)) {
            startRound(gameCode);
        }
    });
    
    socket.on('playAgain', (gameCode) => {
        const game = games[gameCode];
        const player = game?.players.find(p => p.id === socket.id);
        if (!game || !player || game.status !== 'game-over') return;

        player.wantsToPlayAgain = true;
        io.to(gameCode).emit('gameUpdate', getGameStateForClient(game));

        if (game.players.length === 2 && game.players.every(p => p.wantsToPlayAgain)) {
            game.players.forEach(p => {
                p.totalScore = 0;
                p.roundScore = 0;
                p.roundsWon = 0;
            });
            game.round = 0;
            startRound(gameCode);
        }
    });

    socket.on('disconnect', () => {
        for (const gameCode in games) {
            const game = games[gameCode];
            const playerIndex = game.players.findIndex(p => p.id === socket.id);
            if (playerIndex !== -1) {
                if (game.intervalId) clearInterval(game.intervalId);
                io.to(gameCode).emit('playerLeft', 'Your opponent has disconnected.');
                delete games[gameCode];
                break;
            }
        }
    });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));