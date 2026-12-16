import { type Data } from '@generated/data'
import { Link } from '@adonisjs/inertia/react'

/** Une vignette : film déjà sorti (année + note) ou film à venir (date de sortie) */
export type MovieCardData = Data.Movie.Variants['toSummary'] | Data.Movie.Variants['toUpcoming']

export default function MovieCard({ movie }: { movie: MovieCardData }) {
  return (
    <Link route="movies.show" routeParams={{ id: movie.id }}>
      {movie.posterUrl ? (
        <img src={movie.posterUrl} alt={movie.title} loading="lazy" />
      ) : (
        <div className="poster-placeholder">Pas d&apos;affiche</div>
      )}
      <h3>{movie.title}</h3>
      {'releaseLabel' in movie ? (
        // Film à venir : la note ne veut rien dire avant la sortie
        <p>{movie.releaseLabel ?? 'Date de sortie inconnue'}</p>
      ) : (
        <p>
          {movie.releaseYear ?? '—'} · {movie.voteAverage.toFixed(1)}/10
        </p>
      )}
    </Link>
  )
}
