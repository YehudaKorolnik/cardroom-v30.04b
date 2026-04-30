import { Action, SessionState, Role } from '../types';

declare const Peer: any;

export class CommsManager {
  private peer: any;
  private connections: any[] = []; // For Host: list of client connections
  private hostConnection: any = null; // For Client: connection to host
  private role: string;
  private sessionId: string;
  private isHost: boolean;
  private onAction?: (action: Action) => void;
  private onState?: (state: SessionState) => void;
  private onConnect?: () => void; // New callback
  private retryTimer: any = null;
  private heartbeatTimer: any = null;
  private lastPongReceived: number = Date.now();
  private lastState: SessionState | null = null; // Cache last state for new connections
  public clientId: string = '';

  constructor(
    role: string,
    sessionId: string,
    onAction?: (action: Action) => void,
    onState?: (state: SessionState) => void,
    onConnect?: () => void
  ) {
    this.role = role;
    this.sessionId = sessionId;
    this.isHost = role === Role.THERAPIST;
    this.onAction = onAction;
    this.onState = onState;
    this.onConnect = onConnect;

    this.initializePeer();

    if (typeof document !== 'undefined') {
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
  }

  private handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      if (this.peer?.disconnected) {
        console.log(`[${this.role}] Visibility restored, reconnecting peer to signaling server...`);
        this.peer.reconnect();
      }
      if (!this.isHost) {
        if (!this.hostConnection || !this.hostConnection.open) {
          console.log(`[${this.role}] Visibility restored, triggering host reconnect...`);
          this.reconnect();
        } else {
          // Check if connection died silently
          if (Date.now() - this.lastPongReceived > 15000) {
            console.warn(`[${this.role}] Connection silently died while sleeping, reconnecting...`);
            this.hostConnection.close();
          } else {
            // Speed up heartbeat to confirm
            this.hostConnection.send({ _internal: 'PING', senderId: this.clientId });
          }
        }
      }
    }
  }

  private initializePeer() {
    // Prefix ID to ensure safe namespace on public PeerJS server
    const peerId = this.isHost ? `cardroom-session-${this.sessionId}` : undefined;

    // cleanup old instances if they exist globally (rare edge case)
    if (this.peer) this.peer.destroy();

    this.peer = new Peer(peerId, {
      debug: 0
    });

    this.peer.on('open', (id: string) => {
      console.log(`[${this.role}] Peer opened: ${id}`);
      this.clientId = id;
      if (!this.isHost) {
        // Small delay to allow host to register its ID if starting simultaneously
        setTimeout(() => this.connectToHost(), 500);
      } else {
        if (this.onConnect) this.onConnect();
      }
    });

    this.peer.on('connection', (conn: any) => {
      if (this.isHost) {
        this.handleIncomingConnection(conn);
      } else {
        conn.on('data', (data: any) => this.handleData(data));
      }
    });

    this.peer.on('error', (err: any) => {
      if (!this.isHost && (err.type === 'peer-unavailable' || err.type === 'network')) {
         // Retry connection if host is not ready yet (do not log as error to avoid noise)
         if (this.retryTimer) clearTimeout(this.retryTimer);
         this.retryTimer = setTimeout(() => this.connectToHost(), 2000);
      } else {
         console.error(`[${this.role}] Peer error:`, err);
      }
    });
  }

  private connectToHost() {
    const hostId = `cardroom-session-${this.sessionId}`;
    console.log(`[${this.role}] Connecting to host: ${hostId}`);
    
    if (this.peer?.disconnected) {
      console.log(`[${this.role}] Peer disconnected from signaling server, reconnecting...`);
      this.peer.reconnect();
    }

    if (this.hostConnection) {
        this.hostConnection.close();
    }

    const conn = this.peer.connect(hostId, {
      reliable: true
    });

    conn.on('open', () => {
      console.log(`[${this.role}] Connected to host`);
      this.hostConnection = conn;
      
      // CRITICAL: Notify the App that the pipe is open so it can send JOIN immediately
      if (this.onConnect) {
        this.onConnect();
      }
      this.startHeartbeat();
    });

    conn.on('data', (data: any) => this.handleData(data));
    
    conn.on('close', () => {
      console.log(`[${this.role}] Connection closed`);
      this.hostConnection = null;
      if (!this.isHost) {
        // Automatically attempt to reconnect to host if the connection drops
        if (this.retryTimer) clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => this.connectToHost(), 2000);
      }
    });
    
    conn.on('error', (err: any) => {
       console.error(`[${this.role}] Connection error:`, err);
    });
  }

  private startHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.lastPongReceived = Date.now();
    
    this.heartbeatTimer = setInterval(() => {
      if (!this.hostConnection || !this.hostConnection.open) return;
      
      if (Date.now() - this.lastPongReceived > 15000) {
        console.warn(`[${this.role}] Missed heartbeats, forcing reconnect...`);
        this.hostConnection.close(); // This will trigger the 'close' event and reconnect logic
        return;
      }
      
      this.hostConnection.send({ _internal: 'PING', senderId: this.clientId });
    }, 5000);
  }

  private handleIncomingConnection(conn: any) {
    console.log(`[HOST] Incoming connection from ${conn.peer}`);
    
    conn.on('open', () => {
      this.connections.push(conn);
      
      // CRITICAL: Immediately send the current state to the new connection
      // This prevents the "Blank Screen" issue if the Client's JOIN packet gets lost
      if (this.lastState) {
          console.log(`[HOST] Sending cached state to new peer ${conn.peer}`);
          conn.send(this.lastState);
      }
    });

    conn.on('data', (data: any) => {
      this.handleData(data, conn);
    });

    conn.on('close', () => {
      this.connections = this.connections.filter(c => c !== conn);
    });
  }

  private handleData(data: any, conn?: any) {
    if (data._internal === 'PING') {
      if (this.isHost && conn && conn.open) {
        conn.send({ _internal: 'PONG' });
      }
      return;
    }
    if (data._internal === 'PONG') {
      this.lastPongReceived = Date.now();
      return;
    }

    if (data.type && data.sender) {
      // It's an Action
      if (this.onAction) this.onAction(data as Action);
    } else if (data.sessionId) {
      // It's State (heuristic: has sessionId)
      if (this.onState) this.onState(data as SessionState);
    }
  }

  public sendAction(action: Action) {
    const actionWithId = { ...action, senderId: this.clientId };
    if (this.isHost) {
        // Host broadcasting its own action to all clients
        this.broadcastAction(actionWithId);
    } else {
      if (this.hostConnection && this.hostConnection.open) {
        this.hostConnection.send(actionWithId);
      } else {
         console.warn(`[${this.role}] Cannot send action, disconnected.`);
      }
    }
  }

  public broadcastAction(action: Action) {
    if (this.isHost) {
      this.connections.forEach(conn => {
        if (conn.open) {
          conn.send(action);
        }
      });
    }
  }

  public setInitialState(state: SessionState) {
    if (this.isHost && this.lastState === null) {
      this.lastState = state;
    }
  }

  public broadcastState(state: SessionState) {
    if (this.isHost) {
      // Cache state for new connections
      this.lastState = state;
      
      this.connections.forEach(conn => {
        if (conn.open) {
          conn.send(state);
        }
      });
    }
  }

  public updateCachedState(state: SessionState) {
    if (this.isHost) {
      this.lastState = state;
    }
  }

  public reconnect() {
    if (!this.isHost) {
      if (this.retryTimer) clearTimeout(this.retryTimer);
      this.connectToHost();
    }
  }

  public cleanup() {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (typeof document !== 'undefined') {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }
    if (this.peer) this.peer.destroy();
  }
}