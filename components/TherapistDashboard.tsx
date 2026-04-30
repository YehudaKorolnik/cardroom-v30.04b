
import React, { useState, useRef } from 'react';
import { SessionState, Action, Role, Mode, SessionType, Card, ClientState, ClientViewMode } from '../types';
import { Button } from './Button';
import { Whiteboard } from './Whiteboard';

const ClientNameInput = ({ role, name, updateName }: { role: Role, name: string, updateName: (role: Role, name: string) => void }) => {
  const [localName, setLocalName] = useState(name);
  const [isFocused, setIsFocused] = useState(false);
  
  React.useEffect(() => {
    if (!isFocused) {
      setLocalName(name);
    }
  }, [name, isFocused]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setLocalName(e.target.value);
    updateName(role, e.target.value);
  };

  return (
    <input 
      className="w-full border rounded px-2 py-1 text-sm focus:border-primary outline-none"
      value={localName}
      onChange={handleChange}
      onFocus={() => setIsFocused(true)}
      onBlur={() => setIsFocused(false)}
    />
  );
};

interface TherapistDashboardProps {
  state: SessionState;
  sendAction: (action: Action) => void;
}

export const TherapistDashboard: React.FC<TherapistDashboardProps> = ({ state, sendAction }) => {
  const [showOptionsModal, setShowOptionsModal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false); // UI State for processing images
  const [wbMinimized, setWbMinimized] = useState(true);
  const [localLaserPos, setLocalLaserPos] = useState<{x: number, y: number, targetRole: string} | null>(null);
  const myState = state.clients[Role.THERAPIST];
  const throttleRef = useRef<Record<string, number>>({});

  // Pinch View State
  const [rawPinchTarget, setRawPinchTarget] = useState<{
    card: Card;
    rect: DOMRect;
    displayRot: number;
    overlayContent?: React.ReactNode;
  } | null>(null);
  
  const [pinchActive, setPinchActive] = useState(false);
  const [showStartModal, setShowStartModal] = useState(false);
  const pinchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  
  // Use a ref to combat React closure staleness during precise DOM transitions
  const pinchStateRef = useRef({ active: false, cardId: null as string | null });

  // When rawPinchTarget is set, wait a split-second so the DOM renders it at scale: 0.4, THEN activate to trigger CSS transition.
  React.useEffect(() => {
    if (rawPinchTarget) {
      pinchStateRef.current.cardId = rawPinchTarget.card.id;
      const t = setTimeout(() => {
        pinchStateRef.current.active = true;
        setPinchActive(true);
      }, 50); // 50ms ensures browser paint
      return () => clearTimeout(t);
    } else {
      pinchStateRef.current.active = false;
      pinchStateRef.current.cardId = null;
      setPinchActive(false);
    }
  }, [rawPinchTarget]);

  const handleCardMouseEnter = (e: React.MouseEvent<HTMLDivElement>, card: Card, displayRot: number = 0, overlayContent?: React.ReactNode) => {
    // Avoid re-triggering if already hovering the same card
    if (rawPinchTarget?.card.id === card.id) return;
    
    // Clear any existing shrink timeouts
    if (pinchTimeoutRef.current) {
      clearTimeout(pinchTimeoutRef.current);
    }
    
    const target = e.currentTarget;
    const rect = target.getBoundingClientRect();
    
    pinchTimeoutRef.current = setTimeout(() => {
      setRawPinchTarget({ card, rect, displayRot, overlayContent });
    }, 800);
  };

  const closePinchView = () => {
    if (pinchTimeoutRef.current) {
      clearTimeout(pinchTimeoutRef.current);
      pinchTimeoutRef.current = null;
    }
    
    if (pinchStateRef.current.active) {
       pinchStateRef.current.active = false;
       setPinchActive(false);
       // Trigger shrink animation
       setTimeout(() => {
         setRawPinchTarget(null);
       }, 200); // Match Tailwind duration-200
    } else {
       setRawPinchTarget(null);
    }
  };

  const handleCardMouseLeave = (cardId: string) => {
    // The overlay is entirely pointer-events-none, so if the mouse leaves the original thumbnail bounds, we immediately close it.
    // By discarding the ID checks here, we guarantee even mid-delay hover-offs cancel perfectly.
    closePinchView();
  };

  const setCurrentMode = (mode: string) => {
    sendAction({ type: 'SET_MODE', payload: mode, sender: Role.THERAPIST });
  };

  const throttle = (key: string, callback: () => void, limit: number) => {
    const now = Date.now();
    if (!throttleRef.current[key] || now - throttleRef.current[key] >= limit) {
      callback();
      throttleRef.current[key] = now;
    }
  };

  const getClientCard = (role: Role) => {
    const client = state.clients[role];
    if (!client) return null;
    const deckOrder = state.deckOrders[role];
    if (!deckOrder) return null;
    const cardId = deckOrder[client.currentCardIndex];
    return state.deck.find(c => c.id === cardId);
  };

  const handleImportTray = (role: Role) => {
    const client = state.clients[role];
    const trayCards = client.tray.map(id => state.deck.find(c => c.id === id)).filter(c => !!c);
    
    const cardWidth = 200;
    const cardHeight = 300;
    const spacing = 20;
    const CANVAS_SIZE = 2000;
    const maxCols = Math.floor(CANVAS_SIZE / (cardWidth + spacing));
    const cols = Math.min(trayCards.length, maxCols);
    const rows = Math.ceil(trayCards.length / maxCols);
    
    const gridWidth = cols * cardWidth + Math.max(0, cols - 1) * spacing;
    const gridHeight = rows * cardHeight + Math.max(0, rows - 1) * spacing;
    
    const offsetX = (CANVAS_SIZE - gridWidth) / 2;
    const offsetY = (CANVAS_SIZE - gridHeight) / 2;

    const newItems = trayCards.map((card, i) => {
      if (!card) return null;
      const clientRotation = client.cardRotations[card.id] || 0;
      const colIndex = i % maxCols;
      const rowIndex = Math.floor(i / maxCols);
      
      const x = offsetX + colIndex * (cardWidth + spacing);
      const y = offsetY + rowIndex * (cardHeight + spacing);
      const rotation = (card.rotation + clientRotation) % 360;

      return {
        id: `wb-${Date.now()}-${i}-${Math.random().toString(36).substr(2,5)}`,
        type: 'CARD',
        content: card.id,
        x,
        y,
        width: cardWidth,
        height: cardHeight,
        rotation,
        createdBy: Role.THERAPIST
      };
    }).filter(item => !!item);

    sendAction({ type: 'IMPORT_TRAY', payload: { items: newItems }, sender: Role.THERAPIST });
  };

  const copyLink = () => {
    const link = `${window.location.origin}${window.location.pathname}?session=${state.sessionId}`;
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // Helper to compress images before sending over PeerJS
  const compressImage = (file: File): Promise<string> => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.readAsDataURL(file);
      reader.onload = (event) => {
        const img = new Image();
        img.src = event.target?.result as string;
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          
          // Max dimension 800px (Good balance for quality vs speed)
          const MAX_SIZE = 800;
          if (width > height) {
            if (width > MAX_SIZE) {
              height *= MAX_SIZE / width;
              width = MAX_SIZE;
            }
          } else {
            if (height > MAX_SIZE) {
              width *= MAX_SIZE / height;
              height = MAX_SIZE;
            }
          }

          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, width, height);
          
          // Compress to JPEG 70% quality
          resolve(canvas.toDataURL('image/jpeg', 0.7));
        };
      };
    });
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      setIsProcessing(true);
      const files = Array.from(e.target.files) as File[];
      const newCards: Card[] = [];

      try {
        // Process sequentially to avoid memory spikes
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          const compressedBase64 = await compressImage(file);
          newCards.push({
            id: `custom-${Date.now()}-${i}`,
            title: file.name,
            imageUrl: compressedBase64,
            rotation: 0
          });
        }
        
        sendAction({ type: 'UPLOAD_DECK', payload: newCards, sender: Role.THERAPIST });
      } catch (err) {
        console.error("Error processing images", err);
        alert("Failed to process some images.");
      } finally {
        setIsProcessing(false);
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    }
  };

  const updateClientName = (role: string, name: string) => {
    sendAction({ 
      type: 'UPDATE_SETTINGS', 
      payload: { names: { [role]: name } }, 
      sender: Role.THERAPIST 
    });
  };

  const forceClientView = (role: Role, cardId: string) => {
    sendAction({ type: 'JUMP_TO_CARD', payload: { targetRole: role, cardId }, sender: Role.THERAPIST });
  };

  const handleDragStart = (e: React.DragEvent, card: Card) => {
    closePinchView(); // Clear pinch view when dragging
    e.dataTransfer.setData('application/cardroom-card', JSON.stringify(card));
    e.dataTransfer.effectAllowed = 'copy';
  };

  const getLaserColor = (r: Role) => {
    switch (r) {
      case Role.THERAPIST: return '#3b82f6'; // Blue
      case Role.CLIENT_A: return '#f43f5e';   // Rose
      case Role.CLIENT_B: return '#10b981';   // Emerald
      default: return '#f43f5e';
    }
  };

  // Handle Therapist Laser Logic for Deck Mode
  const handleTherapistMouseMove = (e: React.MouseEvent, rotation: number, targetRole: string) => {
    if (myState?.laserMode && state.mode === 'deck') {
       const rect = e.currentTarget.getBoundingClientRect();
       
       // Get center of the card in screen space
       const centerX = rect.left + rect.width / 2;
       const centerY = rect.top + rect.height / 2;

       // Vector from center to pointer
       const dx = e.clientX - centerX;
       const dy = e.clientY - centerY;

       // Inverse rotate the vector to get coordinates relative to the unrotated card
       const angleRad = (-rotation * Math.PI) / 180;
       const nx = dx * Math.cos(angleRad) - dy * Math.sin(angleRad);
       const ny = dx * Math.sin(angleRad) + dy * Math.cos(angleRad);

       // Get original dimensions (unrotated)
       const cardWidth = (e.currentTarget as HTMLElement).offsetWidth;
       const cardHeight = (e.currentTarget as HTMLElement).offsetHeight;

       // Map back to 0-1 coordinates relative to the card's top-left
       let x = (nx + cardWidth / 2) / cardWidth;
       let y = (ny + cardHeight / 2) / cardHeight;
       
       if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
          setLocalLaserPos({ x, y, targetRole });
          throttle('therapist-laser', () => {
            sendAction({ type: 'UPDATE_LASER', payload: { x, y, active: true }, sender: Role.THERAPIST });
          }, 30);
       }
    }
  };

  const handleTherapistMouseLeave = () => {
     if (myState?.laserMode) {
        setLocalLaserPos(null);
        sendAction({ type: 'UPDATE_LASER', payload: { active: false }, sender: Role.THERAPIST });
     }
  };

  return (
    <div className="h-screen h-[100dvh] min-h-[100dvh] w-full flex bg-gray-100 overflow-hidden font-sans text-gray-800">
      
      {/* Sidebar */}
      <div className="w-80 bg-white border-r flex flex-col shadow-lg z-20 flex-shrink-0 h-full">
        <div className="p-4 border-b bg-teal-50">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-bold text-primary">Cardroom Host</h1>
            <button 
              onClick={() => setShowOptionsModal(true)}
              className="p-1.5 rounded-md hover:bg-teal-100 text-teal-700 transition"
              title="Options"
            >
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>
            </button>
          </div>
          <div className="flex items-center justify-between mt-2">
             <span className="text-xs font-mono bg-white border px-2 py-1 rounded text-gray-600 select-all">
               ID: {state.sessionId}
             </span>
             <Button size="sm" variant="secondary" className="text-xs h-7" onClick={copyLink}>
               {copied ? 'Copied!' : 'Copy Link'}
             </Button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto custom-scrollbar min-h-0">
          {/* Config */}
          <div className="p-4 border-b">
            <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider mb-3">Configuration</h3>
            
            <div className="flex bg-gray-100 p-1 rounded-lg mb-4 relative">
              {state.status === 'ACTIVE' && <div className="absolute inset-0 bg-white/50 cursor-not-allowed z-10" title="Cannot change mode during active session" />}
              <button 
                className={`flex-1 text-xs py-1.5 rounded-md font-medium transition-all ${state.sessionType === SessionType.SINGLE ? 'bg-white shadow text-primary' : 'text-gray-500'}`}
                onClick={() => sendAction({ type: 'UPDATE_SETTINGS', payload: { sessionType: SessionType.SINGLE }, sender: Role.THERAPIST })}
              >
                Single
              </button>
              <button 
                className={`flex-1 text-xs py-1.5 rounded-md font-medium transition-all ${state.sessionType === SessionType.COUPLE ? 'bg-white shadow text-primary' : 'text-gray-500'}`}
                onClick={() => sendAction({ type: 'UPDATE_SETTINGS', payload: { sessionType: SessionType.COUPLE }, sender: Role.THERAPIST })}
              >
                Couple
              </button>
            </div>

            <div className="space-y-2">
              <div>
                <label className="text-xs text-gray-500 block mb-1">Client A Name</label>
                <ClientNameInput 
                  role={Role.CLIENT_A}
                  name={state.clients[Role.CLIENT_A].name}
                  updateName={updateClientName}
                />
              </div>
              {state.sessionType === SessionType.COUPLE && (
                <div>
                  <label className="text-xs text-gray-500 block mb-1">Client B Name</label>
                  <ClientNameInput 
                    role={Role.CLIENT_B}
                    name={state.clients[Role.CLIENT_B].name}
                    updateName={updateClientName}
                  />
                </div>
              )}
            </div>
            
            {state.clients[Role.OBSERVER].isConnected && (
              <div className="mt-4 p-2 bg-teal-50 border border-teal-100 rounded-lg flex items-center justify-between">
                <span className="text-xs font-medium text-teal-700 flex items-center">
                  <span className="w-2 h-2 bg-teal-500 rounded-full mr-2 animate-pulse" />
                  Computer View Connected
                </span>
              </div>
            )}
          </div>

          {/* Waiting Room */}
          {(Object.values(state.clients) as ClientState[]).some(c => c.isConnected && !c.isAdmitted && c.role !== Role.THERAPIST) && (
            <div className="p-4 border-b bg-amber-50">
              <h3 className="text-xs font-bold text-amber-600 uppercase tracking-wider mb-3">Waiting Room</h3>
              <div className="space-y-2">
                {(Object.values(state.clients) as ClientState[]).filter(c => c.isConnected && !c.isAdmitted && c.role !== Role.THERAPIST).map(client => (
                  <div key={client.role} className="flex items-center justify-between bg-white p-2 rounded border border-amber-200 shadow-sm">
                    <div className="flex flex-col">
                      <span className="text-sm font-bold text-gray-700">{client.name}</span>
                      <span className="text-[10px] text-gray-500 uppercase">{client.role.replace('_', ' ')}</span>
                    </div>
                    <Button 
                      size="sm" 
                      className="h-7 text-xs px-3 bg-green-600 hover:bg-green-700" 
                      onClick={() => sendAction({ type: 'ADMIT_CLIENT', payload: { role: client.role }, sender: Role.THERAPIST })}
                    >
                      Admit
                    </Button>
                  </div>
                ))}
              </div>
            </div>
          )}

           {/* Live Trays */}
           <div className="p-4 space-y-4 border-b">
            <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider">Live Trays</h3>
            {[Role.CLIENT_A, Role.CLIENT_B].map((role) => {
              if (state.sessionType === SessionType.SINGLE && role === Role.CLIENT_B) return null;
              const client = state.clients[role as Role];
              return (
                <div key={role} className="bg-slate-50 p-3 rounded-lg border">
                  <div className="flex justify-between items-center mb-2">
                    <span className={`font-semibold text-sm ${role === Role.CLIENT_A ? 'text-amber-600' : 'text-pink-600'}`}>
                      {client.name}
                      {client.viewMode !== ClientViewMode.DECK && (
                        <span className="ml-2 text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full uppercase tracking-tighter font-bold animate-pulse">
                          Viewing {client.viewMode}
                        </span>
                      )}
                    </span>
                    <span className="text-xs bg-white px-2 py-0.5 rounded border">
                      {client.tray.length} cards
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {client.tray.map(cardId => {
                      const card = state.deck.find(c => c.id === cardId);
                      if (!card) return null;
                      const rot = client.cardRotations[cardId] || 0;
                      const displayRot = (card.rotation || 0) + rot;

                      return (
                        <div 
                          key={cardId} 
                          className="w-full aspect-square bg-white rounded shadow-sm border border-gray-200 cursor-grab active:cursor-grabbing hover:ring-2 hover:ring-blue-300 flex items-center justify-center p-1 overflow-hidden"
                          title="Drag to Whiteboard or Click to Show"
                          draggable
                          onDragStart={(e) => handleDragStart(e, card)}
                          onClick={() => forceClientView(role as Role, cardId)}
                          onMouseEnter={(e) => handleCardMouseEnter(e, card, displayRot)}
                          onMouseLeave={() => handleCardMouseLeave(card.id)}
                        >
                          <img 
                            src={state.settings?.twoSidedMode && card.isFlipped && card.backImageUrl ? card.backImageUrl : card.imageUrl} 
                            className="max-w-full max-h-full object-contain transition-transform duration-300 rounded"
                            style={{ transform: `rotate(${displayRot}deg)` }}
                          />
                        </div>
                      )
                    })}
                  </div>
                  {client.tray.length === 0 && <span className="text-xs text-gray-400 block text-center py-2 italic">Empty Tray</span>}
                  {client.tray.length > 0 && (
                    <div className="mt-2 flex justify-end">
                      <Button size="sm" variant="secondary" className="text-xs h-7" onClick={() => handleImportTray(role as Role)}>
                        Import All
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Deck Management */}
          <div className="p-4 pb-20">
             <div className="flex justify-between items-center mb-3">
               <h3 className="text-xs font-bold text-gray-400 uppercase tracking-wider">Card Deck ({state.deck.length})</h3>
               <div className="space-x-1">
                 <input 
                    type="file" 
                    ref={fileInputRef} 
                    className="hidden" 
                    multiple 
                    accept="image/*" 
                    onChange={handleFileUpload} 
                 />
                 <button className="text-xs text-blue-600 hover:underline" onClick={() => fileInputRef.current?.click()}>
                   {isProcessing ? 'Processing...' : 'Upload'}
                 </button>
                 <span className="text-gray-300">|</span>
                 <button className="text-xs text-red-600 hover:underline" onClick={() => sendAction({ type: 'CLEAR_DECK', sender: Role.THERAPIST })}>Clear</button>
               </div>
             </div>
             <div className="grid grid-cols-3 gap-2">
                {state.deck.map(card => (
                  <div 
                    key={card.id} 
                    className="aspect-square relative group bg-gray-100 rounded border hover:border-blue-400 transition-colors cursor-grab active:cursor-grabbing flex items-center justify-center p-1"
                    draggable
                    onDragStart={(e) => handleDragStart(e, card)}
                    onMouseEnter={(e) => handleCardMouseEnter(e, card, card.rotation)}
                    onMouseLeave={() => handleCardMouseLeave(card.id)}
                  >
                     {state.settings?.twoSidedMode && card.backImageUrl ? (
                       <div className="flex w-full h-full gap-1 p-0.5">
                         <img src={card.imageUrl} className="w-1/2 h-full object-contain bg-white rounded shadow-sm border border-gray-200" alt="front" />
                         <img src={card.backImageUrl} className="w-1/2 h-full object-contain bg-opacity-80 bg-white rounded shadow-sm border border-gray-200" alt="back" />
                       </div>
                     ) : (
                       <img src={card.imageUrl} className="w-full h-full object-contain bg-white" alt="thumbnail" />
                     )}
                     <div className="absolute inset-0 bg-black/80 opacity-0 group-hover:opacity-100 flex flex-col items-center justify-center gap-1 transition-opacity z-10 w-full h-full pb-2">
                        <button onClick={() => forceClientView(Role.CLIENT_A, card.id)} className="text-[10px] bg-amber-600 text-white px-2 py-0.5 rounded w-16 hover:bg-amber-500">Show A</button>
                        {state.sessionType === SessionType.COUPLE && (
                          <button onClick={() => forceClientView(Role.CLIENT_B, card.id)} className="text-[10px] bg-pink-600 text-white px-2 py-0.5 rounded w-16 hover:bg-pink-500">Show B</button>
                        )}
                     </div>
                     <button 
                        className="absolute top-0 right-0 bg-red-600 text-white w-5 h-5 flex items-center justify-center text-xs opacity-0 group-hover:opacity-100 z-20 hover:bg-red-700 m-1 rounded-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          sendAction({ type: 'DELETE_CARD', payload: { id: card.id }, sender: Role.THERAPIST });
                        }}
                     >
                       ×
                     </button>
                  </div>
                ))}
             </div>
             {state.deck.length === 0 && <div className="text-center text-xs text-gray-400 italic mt-4">No cards uploaded</div>}
          </div>
        </div>

        <div className="p-4 border-t bg-gray-50 mt-auto">
          <Button className="w-full" variant="danger" onClick={() => sendAction({ type: 'RESET', sender: Role.THERAPIST })}>
            Reset Session
          </Button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Toolbar */}
        <div className="h-16 bg-white border-b flex items-center justify-between px-6 shadow-sm z-10">
          <div className="flex space-x-4">
            <Button 
              variant={state.mode === 'deck' ? 'primary' : 'secondary'}
              onClick={() => sendAction({ type: 'SET_MODE', payload: 'deck', sender: Role.THERAPIST })}
            >
              Deck View
            </Button>
            <Button 
              variant={state.mode === 'whiteboard' ? 'primary' : 'secondary'}
              onClick={() => setCurrentMode('whiteboard')}
            >
              Whiteboard
            </Button>
          </div>
          
          <div className="flex items-center space-x-4">
             {/* Consistent Spotlight Button */}
             <button 
               className={`w-10 h-10 rounded-full flex items-center justify-center transition-all border shadow-sm ${myState?.laserMode ? 'bg-green-600 text-white border-green-600 ring-2 ring-green-200' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}
               onClick={() => sendAction({ type: 'TOGGLE_LASER_MODE', sender: Role.THERAPIST })}
               title="Toggle Spotlight"
             >
                {/* Pointing Hand Icon */}
                <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 6c0 2-2 2-2 4v10a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V10c0-2-2-2-2-4V2h12z"/><line x1="6" y1="6" x2="18" y2="6"/><line x1="12" y1="12" x2="12" y2="12"/></svg>
             </button>

            {state.mode === 'whiteboard' && (
              <div className="flex items-center space-x-2">
                <button 
                  className={`w-10 h-10 rounded-full flex items-center justify-center transition-all border shadow-sm ${!wbMinimized ? 'bg-blue-600 text-white border-blue-600 ring-2 ring-blue-200' : 'bg-white text-gray-600 border-gray-300 hover:bg-gray-50'}`}
                  onClick={() => setWbMinimized(!wbMinimized)}
                  title={wbMinimized ? "Show Whiteboard Tools" : "Hide Whiteboard Tools"}
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                </button>
                <Button 
                 variant={!state.whiteboard.clientMovementUnlocked ? 'danger' : 'secondary'}
                 onClick={() => sendAction({ type: 'TOGGLE_LOCK', sender: Role.THERAPIST })}
                >
                  {!state.whiteboard.clientMovementUnlocked ? 'Unlock Clients' : 'Lock Clients'}
                </Button>
              </div>
            )}
            <div className={`text-sm font-medium px-3 py-1 rounded ${state.status === 'ACTIVE' ? 'bg-green-100 text-green-800' : 'bg-yellow-100 text-yellow-800'}`}>
              {state.status === 'WAITING' ? 'Waiting for Start' : 'Session Active'}
            </div>
            {state.status === 'WAITING' && (
                <Button onClick={() => setShowStartModal(true)}>
                 Start Session
               </Button>
            )}
          </div>
        </div>

        {/* Start Session Modal */}
        {showStartModal && (
          <div className="fixed inset-0 bg-black/50 z-[100] flex items-center justify-center p-4">
            <div className="bg-white rounded-xl shadow-2xl p-8 w-full max-w-md text-center">
              <h2 className="text-2xl font-bold mb-4">Start Session</h2>
              <p className="text-gray-600 mb-8 leading-relaxed">
                You will be redirected to the pre-session form to fill out and submit. 
                After submitting, please return to this tab to continue your session.
              </p>
              <div className="flex justify-center gap-4">
                <Button variant="secondary" onClick={() => setShowStartModal(false)}>
                  Cancel
                </Button>
                <Button 
                  onClick={() => {
                    const preUrl = 'https://docs.google.com/forms/d/e/1FAIpQLScPyHupQQSRo9YAb-bWxdUoKwhg5_yCkUMrkim4tv7ri05tgg/viewform?usp=header';
                    
                    // We dispatch state updates immediately so the dashboard updates.
                    sendAction({ type: 'START_SESSION', sender: Role.THERAPIST });
                    sendAction({ type: 'SET_MODE', payload: 'deck', sender: Role.THERAPIST });
                    
                    // Close this modal
                    setShowStartModal(false);

                    // Defer open to not interrupt state update, using 1s delay as requested, 
                    // though browsers might block async window.open.
                    setTimeout(() => {
                      window.open(preUrl, '_blank');
                    }, 1000);
                  }}
                >
                  Proceed to Form
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* Viewport */}
        <div className="flex-1 bg-gray-200 relative overflow-hidden">
          <div className="h-full flex items-center justify-center p-8 gap-8 relative">
            {[Role.CLIENT_A, Role.CLIENT_B].map(role => {
               if (state.sessionType === SessionType.SINGLE && role === Role.CLIENT_B) return null;
               const card = getClientCard(role as Role);
               const client = state.clients[role as Role];
               
               const clientRot = (card && client.cardRotations) ? (client.cardRotations[card.id] || 0) : 0;
               const totalRotation = (card?.rotation || 0) + clientRot;

               return (
                 <div key={role} className="flex flex-col items-center h-full w-full flex-1 min-w-[280px] max-w-2xl">
                   <div 
                     className={`relative w-full h-full rounded-2xl shadow-xl bg-white flex flex-col overflow-hidden border-4 ${role === Role.CLIENT_A ? 'border-amber-400' : 'border-pink-400'}`}
                     style={{ cursor: myState?.laserMode ? 'crosshair' : 'default' }}
                   >
                      {card ? (
                        <div className="flex-1 relative bg-gray-50 p-2 flex items-center justify-center min-w-0 min-h-0">
                           <div 
                             className="w-full aspect-square flex items-center justify-center relative min-w-0 min-h-0"
                             style={{ transform: `rotate(${totalRotation}deg)` }}
                           >
                             <div 
                               className="relative inline-flex max-w-full max-h-full min-w-0 min-h-0"
                               onMouseMove={(e) => handleTherapistMouseMove(e, totalRotation, role)}
                               onMouseLeave={handleTherapistMouseLeave}
                               onTouchStart={(e) => {
                                 if (myState?.laserMode) {
                                   e.preventDefault();
                                   const touch = e.touches[0];
                                   handleTherapistMouseMove({ clientX: touch.clientX, clientY: touch.clientY, currentTarget: e.currentTarget } as any, totalRotation, role);
                                 }
                               }}
                               onTouchMove={(e) => {
                                 if (myState?.laserMode) {
                                   e.preventDefault();
                                   const touch = e.touches[0];
                                   handleTherapistMouseMove({ clientX: touch.clientX, clientY: touch.clientY, currentTarget: e.currentTarget } as any, totalRotation, role);
                                 }
                               }}
                               onTouchEnd={(e) => {
                                 if (myState?.laserMode) {
                                   e.preventDefault();
                                   handleTherapistMouseLeave();
                                 }
                               }}
                             >
                               <img 
                                 src={state.settings?.twoSidedMode && card.isFlipped && card.backImageUrl ? card.backImageUrl : card.imageUrl} 
                                 className="max-w-full max-h-full min-w-0 min-h-0 object-contain shadow-md bg-white transition-transform duration-300 pointer-events-none"
                               />
                               
                               {/* LASERS INSIDE ROTATED CONTAINER */}
                               {(Object.values(state.clients) as ClientState[]).map((c) => {
                                  if (!c.laser || !c.laser.active || c.role === Role.THERAPIST) return null;
                                  const color = getLaserColor(c.role);
                                  return (
                                    <div 
                                      key={c.id}
                                      className="absolute w-4 h-4 rounded-full z-50 transition-all duration-75 pointer-events-none"
                                      style={{
                                        backgroundColor: color,
                                        boxShadow: `0 0 15px 4px ${color}`,
                                        mixBlendMode: 'multiply',
                                        left: `${c.laser!.x * 100}%`,
                                        top: `${c.laser!.y * 100}%`,
                                        transform: 'translate(-50%, -50%)'
                                      }}
                                    />
                                  )
                               })}
                               
                               {/* Local Laser */}
                               {localLaserPos && localLaserPos.targetRole === role && (
                                 <div 
                                   className="absolute w-4 h-4 rounded-full z-50 pointer-events-none"
                                   style={{
                                     backgroundColor: getLaserColor(Role.THERAPIST),
                                     boxShadow: `0 0 15px 4px ${getLaserColor(Role.THERAPIST)}`,
                                     mixBlendMode: 'multiply',
                                     left: `${localLaserPos.x * 100}%`,
                                     top: `${localLaserPos.y * 100}%`,
                                     transform: 'translate(-50%, -50%)'
                                   }}
                                 />
                               )}
                             </div>
                           </div>

                           {/* Therapist Overlay Controls */}
                           {state.mode !== 'whiteboard' && (
                             <div className="absolute bottom-4 left-0 right-0 flex items-center justify-center gap-3 z-[60]">
                               {/* Heart Button */}
                               <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    sendAction({ 
                                      type: client.tray.includes(card.id) ? 'REMOVE_FROM_TRAY' : 'ADD_TO_TRAY', 
                                      payload: { cardId: card.id }, 
                                      // Make the sender the target client so the reducer knows WHICH tray to add it to
                                      sender: role as Role 
                                    });
                                  }}
                                  className={`w-12 h-12 rounded-full shadow-md flex items-center justify-center transition-all ${client.tray.includes(card.id) ? 'bg-rose-600 text-white' : 'bg-white text-gray-400 hover:text-rose-400 border border-gray-200'}`}
                                  title="Toggle in Client's Tray"
                               >
                                 {client.tray.includes(card.id) ? (
                                    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="0" strokeLinecap="round" strokeLinejoin="round"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>
                                 ) : (
                                    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"></path></svg>
                                 )}
                               </button>
                               
                               {/* Flip Button */}
                               {state.settings?.twoSidedMode && card.backImageUrl && (
                                  <button
                                    className="w-12 h-12 bg-white/90 backdrop-blur rounded-full shadow-md flex items-center justify-center text-gray-700 hover:bg-gray-100 transition-all border border-gray-200"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      sendAction({ type: 'FLIP_CARD', payload: { cardId: card.id }, sender: Role.THERAPIST });
                                    }}
                                    title="Flip Card"
                                  >
                                    <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/></svg>
                                  </button>
                               )}
                             </div>
                           )}
                        </div>
                      ) : (
                        <span className="text-gray-500 text-center px-4">No Card</span>
                      )}
                      
                      {!client.isConnected && (
                        <div className="absolute inset-0 bg-white/80 flex items-center justify-center text-red-500 font-bold z-50">
                          Disconnected
                        </div>
                      )}
                   </div>
                   <h3 className="mt-4 font-bold text-gray-700 flex items-center">
                      {client.name}
                      {client.viewMode !== ClientViewMode.DECK && (
                        <span className="ml-2 text-[10px] bg-blue-600 text-white px-2 py-0.5 rounded-full uppercase animate-pulse">
                          {client.viewMode}
                        </span>
                      )}
                    </h3>
                   <p className="text-sm text-gray-500">Card {client.currentCardIndex + 1}</p>
                 </div>
               );
            })}
          </div>

          {/* Whiteboard Overlay */}
          <Whiteboard 
            items={state.whiteboard.items}
            deck={state.deck}
            clients={state.clients}
            currentUserRole={Role.THERAPIST}
            clientMovementUnlocked={state.whiteboard.clientMovementUnlocked}
            clientDrawingUnlocked={state.whiteboard.clientDrawingUnlocked}
            isLaserMode={myState?.laserMode}
            mode={state.mode}
            onMoveItem={(id, x, y) => sendAction({ type: 'MOVE_WB_ITEM', payload: { id, x, y }, sender: Role.THERAPIST })}
            onLaserMove={(x, y, active) => {
              throttle('therapist-wb-laser', () => {
                sendAction({ type: 'UPDATE_LASER', payload: { x, y, active }, sender: Role.THERAPIST });
              }, 30);
            }}
            sendAction={sendAction}
            historyIndex={state.whiteboard.historyIndex}
            historyLength={state.whiteboard.history.length}
            isMinimized={wbMinimized}
            setIsMinimized={setWbMinimized}
          />
        </div>
      </div>

      {/* Pinch View Overlay */}
      {rawPinchTarget && (
        <div 
          className="fixed z-[200] flex items-center justify-center transition-all duration-200 ease-out pointer-events-none"
          style={{
            top: rawPinchTarget.rect.top + rawPinchTarget.rect.height / 2,
            left: rawPinchTarget.rect.left + rawPinchTarget.rect.width / 2,
            transform: `translate(-50%, -50%) scale(${pinchActive ? 1 : 0.4})`,
            width: rawPinchTarget.rect.width * (state.settings?.twoSidedMode && rawPinchTarget.card.backImageUrl ? 5 : 2.5),
            height: rawPinchTarget.rect.height * 2.5,
            opacity: pinchActive ? 1 : 0,
          }}
        >
          {state.settings?.twoSidedMode && rawPinchTarget.card.backImageUrl ? (
            <div className="absolute w-full h-full flex gap-2 p-1">
               <img 
                 src={rawPinchTarget.card.imageUrl} 
                 className="w-1/2 h-full object-contain bg-white rounded-xl shadow-2xl border-2 border-primary/20"
                 style={{ transform: `rotate(0deg)` }}
               />
               <img 
                 src={rawPinchTarget.card.backImageUrl} 
                 className="w-1/2 h-full object-contain bg-white rounded-xl shadow-2xl border-2 border-primary/20"
                 style={{ transform: `rotate(0deg)` }}
               />
            </div>
          ) : (
            <img 
              src={rawPinchTarget.card.imageUrl} 
              className="absolute w-full h-full object-contain bg-white rounded-xl shadow-2xl border-2 border-primary/20"
              style={{ transform: `rotate(0deg)` }}
            />
          )}
        </div>
      )}

      {/* Options Modal */}
      {showOptionsModal && (
        <div className="fixed inset-0 bg-black/50 z-[100] flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl p-6 w-full max-w-md">
            <h2 className="text-xl font-bold mb-6">Deck Options</h2>
            
            <div className="space-y-6 mb-8">
              {/* Shuffle deck on start */}
              <div 
                className="flex items-start justify-between cursor-pointer group"
                onClick={() => sendAction({ type: 'UPDATE_SETTINGS', payload: { shuffleOnStart: !(state.settings?.shuffleOnStart !== false) }, sender: Role.THERAPIST })}
              >
                <div className="flex pr-4">
                  <div className="mt-0.5 text-gray-500 mr-3 group-hover:text-blue-500 transition-colors">
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 18h1.4c1.3 0 2.5-.6 3.3-1.7l6.1-8.6c.7-1.1 2-1.7 3.3-1.7H22"/><path d="m18 2 4 4-4 4"/><path d="M2 6h1.9c1.5 0 2.9.9 3.6 2.2"/><path d="M22 18h-5.9c-1.3 0-2.6-.7-3.3-1.8l-.5-.8"/><path d="m18 14 4 4-4 4"/></svg>
                  </div>
                  <div className="flex flex-col">
                     <span className="font-medium text-gray-800 text-sm">Shuffle deck on start</span>
                     <span className="text-xs text-gray-500 mt-1">Randomize the order of the deck cards when starting the session.</span>
                  </div>
                </div>
                <button
                  role="switch"
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 ${state.settings?.shuffleOnStart !== false ? 'bg-blue-600' : 'bg-gray-200'}`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${state.settings?.shuffleOnStart !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              {/* Randomize card rotation */}
              <div 
                className="flex items-start justify-between cursor-pointer group"
                onClick={() => sendAction({ type: 'UPDATE_SETTINGS', payload: { randomRotation: !(state.settings?.randomRotation !== false) }, sender: Role.THERAPIST })}
              >
                <div className="flex pr-4">
                  <div className="mt-0.5 text-gray-500 mr-3 group-hover:text-amber-500 transition-colors">
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
                  </div>
                  <div className="flex flex-col">
                     <span className="font-medium text-gray-800 text-sm">Randomize card rotation</span>
                     <span className="text-xs text-gray-500 mt-1">Give uploaded cards a random rotation (0°, 90°, 180°, 270°) to increase variety.</span>
                  </div>
                </div>
                <button
                  role="switch"
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 ${state.settings?.randomRotation !== false ? 'bg-amber-500' : 'bg-gray-200'}`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${state.settings?.randomRotation !== false ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>

              {/* Two-sided card mode */}
              <div 
                className="flex items-start justify-between cursor-pointer group"
                onClick={() => sendAction({ type: 'UPDATE_SETTINGS', payload: { twoSidedMode: !state.settings?.twoSidedMode }, sender: Role.THERAPIST })}
              >
                <div className="flex pr-4">
                  <div className="mt-0.5 text-gray-500 mr-3 group-hover:text-pink-500 transition-colors">
                    <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>
                  </div>
                  <div className="flex flex-col">
                     <span className="font-medium text-gray-800 text-sm">Two-sided card mode</span>
                     <span className="text-xs text-gray-500 mt-1">Group paired uploaded images into a single card with a flippable front and back.</span>
                  </div>
                </div>
                <button
                  role="switch"
                  className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-pink-500 focus:ring-offset-2 ${!!state.settings?.twoSidedMode ? 'bg-pink-500' : 'bg-gray-200'}`}
                >
                  <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${!!state.settings?.twoSidedMode ? 'translate-x-6' : 'translate-x-1'}`} />
                </button>
              </div>
            </div>

            <div className="flex justify-end pt-4 border-t border-gray-100">
              <Button onClick={() => setShowOptionsModal(false)} variant="secondary">Done</Button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};
