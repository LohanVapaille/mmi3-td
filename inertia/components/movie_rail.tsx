import MovieCard, { type MovieCardData } from '~/components/movie_card'
import { Link } from '@adonisjs/inertia/react'

type MovieRailProps = {
  title: string
  movies: MovieCardData[]
  /** Affiche le lien « Tout voir » vers le catalogue (oui par défaut) */
  showAllLink?: boolean
}

export default function MovieRail({ title, movies, showAllLink = true }: MovieRailProps) {
  if (movies.length === 0) {
    return null
  }

  return (
    <section className="rail">
      <div className="rail-header">
        <h2>{title}</h2>
        {showAllLink && <Link route="movies.index">Tout voir ›</Link>}
      </div>

      <ul className="movie-grid">
        {movies.map((movie) => (
          <li key={movie.id}>
            <MovieCard movie={movie} />
          </li>
        ))}
      </ul>
    </section>
  )
}
