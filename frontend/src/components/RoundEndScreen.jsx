import React, { useState, useEffect } from 'react';

function RoundEndScreen({ gameState, socketId, onPlayerReady, onAppealWord }) {
    const me = gameState.players.find(p => p.id === socketId);
    const opponent = gameState.players.find(p => p.id !== socketId);
    const [appealingWord, setAppealingWord] = useState(null);
    
    // Clear appealing state when game state updates (e.g. appeal finishes)
    useEffect(() => {
        setAppealingWord(null);
    }, [gameState]);

    const handleAppeal = (word) => {
        setAppealingWord(word);
        onAppealWord(word);
    };
    
    return (
        <div className="round-end-screen card">
            <h2>Round {gameState.round} Over!</h2>
            <h3>Round Winner: {gameState.roundWinner}</h3>
            
            <div className="score-summary">
                <div className="player-score">
                    <h4>{me.name} (You)</h4>
                    <p>Round Score: {me.roundScore}</p>
                    <p>Total Score: {me.totalScore}</p>
                    
                    {me.rejectedWords && me.rejectedWords.length > 0 && (
                        <div className="rejected-words" style={{ marginTop: '1rem', padding: '0.5rem', background: 'rgba(255,255,255,0.05)', borderRadius: '8px' }}>
                            <h5 style={{ color: '#ff6b6b' }}>Rejected Words</h5>
                            <ul style={{ listStyle: 'none', padding: 0 }}>
                                {me.rejectedWords.map(word => (
                                    <li key={word} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem' }}>
                                        <span>{word.toUpperCase()}</span>
                                        <button 
                                            onClick={() => handleAppeal(word)} 
                                            disabled={me.appealedWords?.includes(word) || appealingWord === word}
                                            className="btn btn-secondary"
                                            style={{ padding: '4px 8px', fontSize: '0.8rem' }}
                                        >
                                            {appealingWord === word ? 'Consulting AI...' : (me.appealedWords?.includes(word) ? 'Appealed' : 'Appeal to AI ⚖️')}
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}
                </div>
                 <div className="player-score">
                    <h4>{opponent.name}</h4>
                    <p>Round Score: {opponent.roundScore}</p>
                    <p>Total Score: {opponent.totalScore}</p>
                </div>
            </div>

            {me.ready ? (
                <p>Waiting for {opponent.name}...</p>
            ) : (
                <button onClick={onPlayerReady} className="btn btn-primary" style={{ marginTop: '1rem' }}>Ready for Next Round</button>
            )}
        </div>
    );
}

export default RoundEndScreen;