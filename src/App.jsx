
import { useState, useEffect, useRef } from "react";
import "./App.css";
import { supabase } from "./supabase";
import mammoth from "mammoth";
import * as XLSX from "xlsx";
import DOMPurify from "dompurify";
import jsmediatags from "jsmediatags";

const BUCKET = "kafamdakiler-dosyalar";

const categories = [
  { id: "all", name: "Tüm dosyalar", icon: "📁" },
  { id: "photos", name: "Fotoğraflar", icon: "🖼️" },
  { id: "videos", name: "Videolar", icon: "🎬" },
  { id: "documents", name: "Belgeler", icon: "📄" },
  { id: "audio", name: "Ses dosyaları", icon: "🎵" },
  { id: "others", name: "Diğer dosyalar", icon: "📦" },
];

function getCategory(file) {
  const type = file.type || "";
  const name = file.name.toLowerCase();

  if (type.startsWith("image/")) return "photos";
  if (type.startsWith("video/")) return "videos";

  if (
    type.startsWith("audio/") ||
    /\.(mp3|wav|m4a|aac|ogg|oga|flac|opus|wma|aiff|aif)$/i.test(name)
  ) {
    return "audio";
  }

  if (
    type === "application/pdf" ||
    type.includes("document") ||
    type.includes("sheet") ||
    type.includes("presentation") ||
    /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|rtf|odt)$/i.test(name)
  ) {
    return "documents";
  }

  return "others";
}

function formatSize(bytes) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function getExtension(name) {
  return name.split(".").pop().toLowerCase();
}

function App() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isRegister, setIsRegister] = useState(false);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const [session, setSession] = useState(null);

  const [files, setFiles] = useState([]);
  const [activeCategory, setActiveCategory] = useState("all");
  const [search, setSearch] = useState("");
  const [viewSize, setViewSize] = useState("medium");
  const [uploading, setUploading] = useState(false);

  const [selectedImage, setSelectedImage] = useState(null);
  const [selectedVideo, setSelectedVideo] = useState(null);
  const [selectedDocument, setSelectedDocument] = useState(null);
  const [selectedAudio, setSelectedAudio] = useState(null);

  const fileInput = useRef(null);

  useEffect(() => {
    let mounted = true;

    async function checkSession() {
      const { data, error } = await supabase.auth.getSession();

      if (!mounted) return;

      if (error) {
        setMessage(error.message);
        return;
      }

      setSession(data.session);

      if (data.session) {
        loadFiles(data.session.user.id);
      }
    }

    checkSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);

      if (newSession) {
        loadFiles(newSession.user.id);
      } else {
        setFiles([]);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  async function loadFiles(userId) {
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .list(userId, {
        limit: 100,
        sortBy: { column: "created_at", order: "desc" },
      });

    if (error) {
      setMessage("Dosyalar yüklenemedi: " + error.message);
      return;
    }

    const folders = (data || []).filter((item) => item.id === null);

    const results = await Promise.all(
      folders.map(async (folder) => {
        const { data: folderFiles, error: folderError } =
          await supabase.storage
            .from(BUCKET)
            .list(`${userId}/${folder.name}`, {
              limit: 100,
              sortBy: { column: "created_at", order: "desc" },
            });

        if (folderError) return [];

        return (folderFiles || [])
          .filter((item) => item.id !== null)
          .map((item) => ({
            name: item.name,
            path: `${userId}/${folder.name}/${item.name}`,
            category: folder.name,
            size: item.metadata?.size || 0,
            type: item.metadata?.mimetype || "",
            createdAt: item.created_at,
          }));
      })
    );

    setFiles(results.flat());
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setMessage("");
    setLoading(true);

    try {
      if (isRegister) {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: window.location.origin,
          },
        });

        if (error) throw error;

        if (data.session) {
          setMessage("Hesabın oluşturuldu ve giriş yapıldı.");
        } else {
          setMessage(
            "Kayıt başarılı! E-posta adresine gelen doğrulama bağlantısını kontrol et."
          );
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email,
          password,
        });

        if (error) throw error;

        setMessage("Giriş başarılı!");
      }
    } catch (error) {
      setMessage(error.message);
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    setLoading(true);

    const { error } = await supabase.auth.signOut();

    if (error) setMessage(error.message);
    else setMessage("Başarıyla çıkış yaptın.");

    setLoading(false);
  }

  async function handleUpload(event) {
    const selectedFiles = Array.from(event.target.files || []);

    if (!selectedFiles.length || !session) return;

    setUploading(true);
    setMessage("");

    try {
      for (const file of selectedFiles) {
        const category = getCategory(file);
        const safeName = file.name.replace(/[^\w.\-() ]/g, "_");

        const uniqueName =
          Date.now() +
          "-" +
          Math.random().toString(36).slice(2, 8) +
          "-" +
          safeName;

        const path = `${session.user.id}/${category}/${uniqueName}`;

        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(path, file, {
            upsert: false,
            contentType: file.type || "application/octet-stream",
          });

        if (error) throw error;
      }

      setMessage("Dosyalar başarıyla yüklendi.");
      await loadFiles(session.user.id);
    } catch (error) {
      setMessage("Yükleme hatası: " + error.message);
    } finally {
      setUploading(false);
      event.target.value = "";
    }
  }

  async function handleDelete(file) {
    const confirmed = window.confirm(
      `"${file.name}" dosyasını silmek istiyor musun?`
    );

    if (!confirmed) return;

    const { error } = await supabase.storage
      .from(BUCKET)
      .remove([file.path]);

    if (error) {
      setMessage("Silme hatası: " + error.message);
      return;
    }

    setSelectedImage(null);
    setSelectedVideo(null);
    setSelectedDocument(null);
    setSelectedAudio(null);

    setMessage("Dosya silindi.");
    await loadFiles(session.user.id);
  }

  async function handleDownload(file) {
    const { data, error } = await supabase.storage
      .from(BUCKET)
      .download(file.path);

    if (error) {
      setMessage("İndirme hatası: " + error.message);
      return;
    }

    const url = URL.createObjectURL(data);
    const link = document.createElement("a");

    link.href = url;
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const filteredFiles = files.filter((file) => {
    const categoryMatch =
      activeCategory === "all" || file.category === activeCategory;

    const searchMatch = file.name
      .toLowerCase()
      .includes(search.toLowerCase());

    return categoryMatch && searchMatch;
  });

  if (!session) {
    return (
      <div className="page">
        <div className="login-card">
          <div className="logo">K</div>
          <h1>Kafamdakiler</h1>

          <p className="subtitle">
            {isRegister
              ? "Yeni hesabını oluştur."
              : "Kişisel alanına hoş geldin."}
          </p>

          <form onSubmit={handleSubmit}>
            <label>E-posta adresi</label>
            <input
              type="email"
              placeholder="E-posta adresini gir"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />

            <label>Şifre</label>
            <input
              type="password"
              placeholder="Şifreni gir"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              minLength={6}
              required
            />

            <button type="submit" disabled={loading}>
              {loading
                ? "İşlem yapılıyor..."
                : isRegister
                ? "Hesap oluştur"
                : "Giriş yap"}
            </button>
          </form>

          {message && <p className="message">{message}</p>}

          <p className="switch-auth">
            {isRegister ? "Zaten hesabın var mı?" : "Henüz hesabın yok mu?"}{" "}
            <span
              onClick={() => {
                setIsRegister(!isRegister);
                setMessage("");
              }}
            >
              {isRegister ? "Giriş yap" : "Kayıt ol"}
            </span>
          </p>

          <div className="footer">Kafamdakiler © 2026</div>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard">
      <aside className="sidebar">
        <div className="brand">
          <div className="logo">K</div>
          <span>Kafamdakiler</span>
        </div>

        <div className="sidebar-title">KÜTÜPHANE</div>

        <nav>
          {categories.map((category) => (
            <button
              key={category.id}
              className={
                activeCategory === category.id ? "nav-item active" : "nav-item"
              }
              onClick={() => setActiveCategory(category.id)}
            >
              <span>{category.icon}</span>
              {category.name}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="user-email">{session.user.email}</div>
          <button className="logout-button" onClick={handleLogout}>
            Çıkış yap
          </button>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div>
            <h1>Dosyalarım</h1>
            <p>Kişisel dijital arşivin.</p>
          </div>

          <button
            className="upload-button"
            onClick={() => fileInput.current?.click()}
            disabled={uploading}
          >
            {uploading ? "Yükleniyor..." : "+ Dosya yükle"}
          </button>

          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            onChange={handleUpload}
          />
        </header>

        {message && <div className="message dashboard-message">{message}</div>}

        <section className="toolbar">
          <input
            type="search"
            placeholder="Dosyalarında ara..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <div className="view-controls">
            <span>Görünüm:</span>

            <button
              className={viewSize === "small" ? "selected" : ""}
              onClick={() => setViewSize("small")}
            >
              Küçük
            </button>

            <button
              className={viewSize === "medium" ? "selected" : ""}
              onClick={() => setViewSize("medium")}
            >
              Orta
            </button>

            <button
              className={viewSize === "large" ? "selected" : ""}
              onClick={() => setViewSize("large")}
            >
              Büyük
            </button>
          </div>
        </section>

        <section className="file-section">
          <div className="section-heading">
            <h2>
              {categories.find((c) => c.id === activeCategory)?.name}
            </h2>
            <span>{filteredFiles.length} dosya</span>
          </div>

          {filteredFiles.length === 0 ? (
            <div className="empty-state">
              <div>📂</div>
              <h3>Henüz dosya bulunmuyor</h3>
              <p>Dosyalarını buraya yükleyerek arşivini oluşturabilirsin.</p>

              <button
                className="upload-button"
                onClick={() => fileInput.current?.click()}
              >
                Dosya yükle
              </button>
            </div>
          ) : (
            <div className={`file-grid ${viewSize}`}>
              {filteredFiles.map((file) => (
                <div className="file-card" key={file.path}>
                  <div className="file-preview">
                    {file.category === "photos" ? (
                      <button
                        className="preview-button"
                        onClick={() => setSelectedImage(file)}
                      >
                        <FilePreview file={file} />
                      </button>
                    ) : file.category === "videos" ? (
                      <button
                        className="video-card-button"
                        onClick={() => setSelectedVideo(file)}
                        title="Videoyu oynat"
                      >
                        <VideoThumbnail file={file} />
                        <span className="video-play-icon">▶</span>
                      </button>
                    ) : file.category === "documents" ? (
                      <button
                        className="document-open-button"
                        onClick={() => setSelectedDocument(file)}
                        title="Belgeyi aç"
                      >
                        <DocumentIcon file={file} />
                      </button>
                    ) : file.category === "audio" ? (
                      <button
                        className="audio-card-button"
                        onClick={() => setSelectedAudio(file)}
                        title="Ses dosyasını oynat"
                      >
                        <AudioThumbnail file={file} />
                        <span className="audio-card-play">▶</span>
                      </button>
                    ) : (
                      <div className="document-placeholder">📦</div>
                    )}
                  </div>

                  <div className="file-info">
                    <strong title={file.name}>{file.name}</strong>
                    <span>{formatSize(file.size)}</span>
                    <span>
                      {file.createdAt
                        ? new Date(file.createdAt).toLocaleDateString("tr-TR")
                        : ""}
                    </span>
                  </div>

                  <div className="file-actions">
                    <button onClick={() => handleDownload(file)}>İndir</button>
                    <button onClick={() => handleDelete(file)}>Sil</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>

      {selectedImage && (
        <div
          className="image-modal"
          onClick={() => setSelectedImage(null)}
        >
          <button
            className="modal-close"
            onClick={() => setSelectedImage(null)}
          >
            ×
          </button>

          <div onClick={(e) => e.stopPropagation()}>
            <FilePreview file={selectedImage} large />
            <p>{selectedImage.name}</p>
          </div>
        </div>
      )}

      {selectedVideo && (
        <VideoModal
          file={selectedVideo}
          onClose={() => setSelectedVideo(null)}
        />
      )}

      {selectedDocument && (
        <DocumentModal
          file={selectedDocument}
          onClose={() => setSelectedDocument(null)}
          onDownload={() => handleDownload(selectedDocument)}
        />
      )}

      {selectedAudio && (
        <AudioModal
          file={selectedAudio}
          onClose={() => setSelectedAudio(null)}
          onDownload={() => handleDownload(selectedAudio)}
        />
      )}
    </div>
  );
}

function DocumentIcon({ file }) {
  const extension = getExtension(file.name);

  const icons = {
    pdf: "📕",
    doc: "📘",
    docx: "📘",
    xls: "📗",
    xlsx: "📗",
    ppt: "📙",
    pptx: "📙",
    txt: "📝",
    rtf: "📝",
  };

  return (
    <div className="document-placeholder">
      <span>{icons[extension] || "📄"}</span>
      <small>{extension.toUpperCase()}</small>
    </div>
  );
}

function FilePreview({ file, large = false }) {
  const [url, setUrl] = useState("");

  useEffect(() => {
    let active = true;

    async function getImage() {
      const { data, error } = await supabase.storage
        .from(BUCKET)
        .createSignedUrl(file.path, 3600);

      if (!active || error || !data?.signedUrl) return;
      setUrl(data.signedUrl);
    }

    getImage();

    return () => {
      active = false;
    };
  }, [file.path]);

  if (!url) {
    return <div className="loading-preview">Yükleniyor...</div>;
  }

  return (
    <img
      src={url}
      alt={file.name}
      className={large ? "large-image" : ""}
    />
  );
}

function VideoThumbnail({ file }) {
  const [url, setUrl] = useState("");
  const [thumbnail, setThumbnail] = useState("");
  const videoRef = useRef(null);

  useEffect(() => {
    let active = true;

    async function getVideoUrl() {
      const { data, error } = await supabase.storage
        .from(BUCKET)
        .createSignedUrl(file.path, 3600);

      if (!active || error || !data?.signedUrl) return;
      setUrl(data.signedUrl);
    }

    getVideoUrl();

    return () => {
      active = false;
    };
  }, [file.path]);

  function createThumbnail() {
    const video = videoRef.current;
    if (!video || thumbnail) return;

    try {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 270;

      const context = canvas.getContext("2d");
      context.drawImage(video, 0, 0, canvas.width, canvas.height);

      setThumbnail(canvas.toDataURL("image/jpeg", 0.75));
    } catch (error) {
      console.warn("Video küçük resmi oluşturulamadı:", error);
    }
  }

  function seekToPreview() {
    const video = videoRef.current;
    if (!video || !Number.isFinite(video.duration)) return;
    video.currentTime = Math.min(0.5, video.duration / 2);
  }

  return (
    <div className="video-thumbnail">
      {thumbnail ? (
        <img src={thumbnail} alt={file.name} />
      ) : (
        <div className="video-thumbnail-fallback">🎬</div>
      )}

      {url && (
        <video
          ref={videoRef}
          src={url}
          crossOrigin="anonymous"
          muted
          playsInline
          preload="metadata"
          className="video-capture-source"
          onLoadedMetadata={seekToPreview}
          onSeeked={createThumbnail}
        />
      )}
    </div>
  );
}

function VideoModal({ file, onClose }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;

    async function getVideoUrl() {
      const { data, error } = await supabase.storage
        .from(BUCKET)
        .createSignedUrl(file.path, 3600);

      if (!active) return;

      if (error || !data?.signedUrl) {
        setError("Video bağlantısı alınamadı. Tekrar deneyebilirsin.");
        return;
      }

      setUrl(data.signedUrl);
    }

    getVideoUrl();

    return () => {
      active = false;
    };
  }, [file.path]);

  return (
    <div className="video-modal" onClick={onClose}>
      <button className="video-modal-close" onClick={onClose}>×</button>

      <div
        className="video-modal-content"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="video-player-area">
          {error ? (
            <p>{error}</p>
          ) : url ? (
            <video
              src={url}
              controls
              autoPlay
              playsInline
              preload="metadata"
              className="main-video-player"
            >
              Tarayıcın bu videoyu oynatmayı desteklemiyor.
            </video>
          ) : (
            <p>Video hazırlanıyor...</p>
          )}
        </div>

        <div className="video-modal-info">
          <strong>{file.name}</strong>
          <span>{formatSize(file.size)}</span>
        </div>
      </div>
    </div>
  );
}

/* Ses dosyası küçük resmi: gömülü kapak varsa gösterir. */
function AudioThumbnail({ file }) {
  const [cover, setCover] = useState("");

  useEffect(() => {
    let active = true;
    let objectUrl = "";

    async function loadCover() {
      const { data, error } = await supabase.storage
        .from(BUCKET)
        .download(file.path);

      if (!active || error || !data) return;

      jsmediatags.read(data, {
        onSuccess: (result) => {
          if (!active) return;

          const picture = result.tags.picture;
          if (!picture) return;

          const imageBlob = new Blob(
            [new Uint8Array(picture.data)],
            { type: picture.format || "image/jpeg" }
          );

          objectUrl = URL.createObjectURL(imageBlob);
          setCover(objectUrl);
        },
        onError: (error) => {
          console.warn("Ses kapağı okunamadı:", error);
        },
      });
    }

    loadCover();

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file.path]);

  return (
    <div className="audio-thumbnail">
      {cover ? (
        <img src={cover} alt="Albüm kapağı" />
      ) : (
        <div className="audio-thumbnail-fallback">♫</div>
      )}
    </div>
  );
}

/* Ses oynatıcı ve gömülü müzik bilgileri. */
function AudioModal({ file, onClose, onDownload }) {
  const [url, setUrl] = useState("");
  const [cover, setCover] = useState("");
  const [title, setTitle] = useState(file.name);
  const [artist, setArtist] = useState("");
  const [album, setAlbum] = useState("");
  const [error, setError] = useState("");
  const audioRef = useRef(null);

  useEffect(() => {
    let active = true;
    let coverObjectUrl = "";

    async function loadAudio() {
      try {
        const { data: signedData, error: signedError } =
          await supabase.storage
            .from(BUCKET)
            .createSignedUrl(file.path, 3600);

        if (signedError) throw signedError;
        if (!active) return;

        setUrl(signedData.signedUrl);

        const { data, error: downloadError } = await supabase.storage
          .from(BUCKET)
          .download(file.path);

        if (downloadError) throw downloadError;
        if (!active) return;

        jsmediatags.read(data, {
          onSuccess: (result) => {
            if (!active) return;

            const tags = result.tags || {};

            if (tags.title) setTitle(tags.title);
            if (tags.artist) setArtist(tags.artist);
            if (tags.album) setAlbum(tags.album);

            if (tags.picture) {
              const picture = tags.picture;
              const imageBlob = new Blob(
                [new Uint8Array(picture.data)],
                { type: picture.format || "image/jpeg" }
              );

              coverObjectUrl = URL.createObjectURL(imageBlob);
              setCover(coverObjectUrl);
            }
          },
          onError: (tagError) => {
            console.warn("Ses bilgileri okunamadı:", tagError);
          },
        });
      } catch (err) {
        if (active) {
          setError(err.message || "Ses dosyası yüklenemedi.");
        }
      }
    }

    loadAudio();

    return () => {
      active = false;
      if (coverObjectUrl) URL.revokeObjectURL(coverObjectUrl);
    };
  }, [file.path]);

  return (
    <div className="audio-modal" onClick={onClose}>
      <div
        className="audio-player-card"
        onClick={(e) => e.stopPropagation()}
      >
        <button className="audio-modal-close" onClick={onClose}>×</button>

        <div className="audio-cover">
          {cover ? (
            <img src={cover} alt={`${title} albüm kapağı`} />
          ) : (
            <div className="audio-cover-fallback">♫</div>
          )}
        </div>

        <div className="audio-track-info">
          <h2>{title}</h2>
          <p>{artist || "Sanatçı bilgisi bulunmuyor"}</p>
          {album && <span>{album}</span>}
        </div>

        {error ? (
          <div className="audio-error">{error}</div>
        ) : url ? (
          <audio
            ref={audioRef}
            className="audio-element"
            src={url}
            controls
            autoPlay
            preload="metadata"
          >
            Tarayıcın bu ses formatını desteklemiyor.
          </audio>
        ) : (
          <p className="audio-loading">Ses dosyası hazırlanıyor...</p>
        )}

        <div className="audio-file-name" title={file.name}>
          {file.name}
        </div>

        <button className="audio-download-button" onClick={onDownload}>
          <span>↓</span> Ses dosyasını indir
        </button>
      </div>
    </div>
  );
}

function DocumentModal({ file, onClose, onDownload }) {
  const [url, setUrl] = useState("");
  const [content, setContent] = useState("");
  const [workbook, setWorkbook] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const extension = getExtension(file.name);

  useEffect(() => {
    let active = true;

    async function loadDocument() {
      setLoading(true);
      setError("");
      setUrl("");
      setContent("");
      setWorkbook(null);

      try {
        const { data: signedData, error: signedError } =
          await supabase.storage
            .from(BUCKET)
            .createSignedUrl(file.path, 3600);

        if (signedError) throw signedError;
        if (!active) return;

        if (!signedData?.signedUrl) {
          throw new Error("Belge bağlantısı alınamadı.");
        }

        setUrl(signedData.signedUrl);

        if (extension === "pdf") {
          setLoading(false);
          return;
        }

        if (extension === "docx") {
          const { data, error: downloadError } = await supabase.storage
            .from(BUCKET)
            .download(file.path);

          if (downloadError) throw downloadError;

          const arrayBuffer = await data.arrayBuffer();
          const result = await mammoth.convertToHtml({ arrayBuffer });

          if (!active) return;

          setContent(DOMPurify.sanitize(result.value));
          setLoading(false);
          return;
        }

        if (extension === "xlsx" || extension === "xls") {
          const { data, error: downloadError } = await supabase.storage
            .from(BUCKET)
            .download(file.path);

          if (downloadError) throw downloadError;

          const arrayBuffer = await data.arrayBuffer();
          const parsedWorkbook = XLSX.read(arrayBuffer, {
            type: "array",
          });

          if (!active) return;

          setWorkbook(parsedWorkbook);
          setLoading(false);
          return;
        }

        if (extension === "txt") {
          const { data, error: downloadError } = await supabase.storage
            .from(BUCKET)
            .download(file.path);

          if (downloadError) throw downloadError;

          const text = await data.text();

          if (!active) return;

          setContent(text);
          setLoading(false);
          return;
        }

        setLoading(false);
      } catch (err) {
        if (!active) return;

        setError(
          "Belge önizlemesi yüklenemedi: " +
            (err.message || "Bilinmeyen hata")
        );

        setLoading(false);
      }
    }

    loadDocument();

    return () => {
      active = false;
    };
  }, [file.path, extension]);

  return (
    <div className="document-modal" onClick={onClose}>
      <div
        className="document-modal-content"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="document-modal-header">
          <div>
            <strong>{file.name}</strong>
            <span>{formatSize(file.size)}</span>
          </div>

          <div className="document-modal-actions">
            <button onClick={onDownload}>İndir</button>
            <button onClick={onClose}>×</button>
          </div>
        </header>

        <div className="document-viewer">
          {loading ? (
            <div className="document-loading">Belge hazırlanıyor...</div>
          ) : error ? (
            <div className="document-error">
              <p>{error}</p>
              <button onClick={onDownload}>Belgeyi indir</button>
            </div>
          ) : extension === "pdf" && url ? (
            <iframe src={url} title={file.name} className="pdf-frame" />
          ) : extension === "docx" ? (
            <div
              className="word-preview"
              dangerouslySetInnerHTML={{ __html: content }}
            />
          ) : extension === "txt" ? (
            <pre className="text-preview">{content}</pre>
          ) : workbook ? (
            <ExcelPreview workbook={workbook} />
          ) : (
            <div className="document-error">
              <h3>Bu dosya türü için önizleme bulunmuyor.</h3>
              <p>Dosyayı indirerek açabilirsin.</p>
              <button onClick={onDownload}>Dosyayı indir</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ExcelPreview({ workbook }) {
  const [activeSheet, setActiveSheet] = useState(
    workbook.SheetNames[0] || ""
  );

  const sheet = workbook.Sheets[activeSheet];

  const rows = sheet
    ? XLSX.utils.sheet_to_json(sheet, {
        header: 1,
        defval: "",
      })
    : [];

  return (
    <div className="excel-preview">
      <div className="excel-sheet-tabs">
        {workbook.SheetNames.map((sheetName) => (
          <button
            key={sheetName}
            className={activeSheet === sheetName ? "active" : ""}
            onClick={() => setActiveSheet(sheetName)}
          >
            {sheetName}
          </button>
        ))}
      </div>

      <div className="excel-table-container">
        <table className="excel-table">
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={rowIndex}>
                {row.map((cell, cellIndex) => (
                  <td key={cellIndex}>{String(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default App;
