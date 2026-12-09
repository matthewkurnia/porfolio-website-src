import BoidsBackground from "@/components/BoidsBackground";
import styles from "./page.module.css";

export default function Home() {
    return (
        <>
            <BoidsBackground />
            <main className={styles.main}>
                <header className={styles.hero}>
                    <h1 className={styles.name}>Matthew Kurnia</h1>
                    {/* TODO: replace placeholder copy */}
                    <p className={styles.tagline}>Placeholder tagline: what I do, in one line.</p>
                </header>

                {/* TODO: replace placeholder links */}
                <nav className={styles.contact} aria-label="Contact">
                    <a href="mailto:hello@example.com">Email</a>
                    <a href="https://github.com/" target="_blank" rel="noreferrer">
                        GitHub
                    </a>
                    <a href="https://www.linkedin.com/" target="_blank" rel="noreferrer">
                        LinkedIn
                    </a>
                </nav>

                <p className={styles.hint}>move · hold · release</p>
            </main>
        </>
    );
}
