package com.shir0o.mileagetracker.data

import android.content.Context
import androidx.room.ColumnInfo
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Transaction
import androidx.room.Upsert
import kotlinx.coroutines.flow.Flow
import net.zetetic.database.sqlcipher.SupportOpenHelperFactory

/** A trip row. Rows are created as soon as recording starts (`completed = 0`). */
@Entity(
    tableName = "local_trips",
    indices = [
        Index(value = ["sync_status", "completed"]),
        Index(value = ["started_at"]),
    ],
)
data class LocalTripEntity(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "vehicle_name") val vehicleName: String,
    @ColumnInfo(name = "vehicle_mac") val vehicleMac: String,
    @ColumnInfo(name = "started_at") val startedAtMs: Long,
    @ColumnInfo(name = "ended_at") val endedAtMs: Long,
    @ColumnInfo(name = "start_lat") val startLat: Double? = null,
    @ColumnInfo(name = "start_lng") val startLng: Double? = null,
    @ColumnInfo(name = "end_lat") val endLat: Double? = null,
    @ColumnInfo(name = "end_lng") val endLng: Double? = null,
    @ColumnInfo(name = "start_address") val startAddress: String? = null,
    @ColumnInfo(name = "end_address") val endAddress: String? = null,
    @ColumnInfo(name = "distance_miles") val distanceMiles: Double = 0.0,
    @ColumnInfo(name = "encoded_polyline") val encodedPolyline: String? = null,
    @ColumnInfo(name = "distance_source") val distanceSource: String = "gps_measured",
    @ColumnInfo(name = "trigger_source") val triggerSource: String,
    @ColumnInfo(name = "captured_at") val capturedAtMs: Long,
    @ColumnInfo(name = "sync_status") val syncStatus: String = SYNC_PENDING,
    @ColumnInfo(name = "retry_count") val retryCount: Int = 0,
    @ColumnInfo(name = "last_error") val lastError: String? = null,
    @ColumnInfo(name = "synced_at") val syncedAtMs: Long? = null,
    @ColumnInfo(name = "completed") val completed: Boolean = false,
) {
    companion object {
        const val SYNC_PENDING = "pending"
        const val SYNC_SYNCED = "synced"
        const val SYNC_FAILED = "failed"
    }
}

/** Incremental mid-drive GPS checkpoints, used for crash and reboot recovery. */
@Entity(
    tableName = "active_points",
    foreignKeys = [
        ForeignKey(
            entity = LocalTripEntity::class,
            parentColumns = ["id"],
            childColumns = ["trip_id"],
            onDelete = ForeignKey.CASCADE,
        ),
    ],
    indices = [Index(value = ["trip_id", "recorded_at"])],
)
data class ActivePointEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    @ColumnInfo(name = "trip_id") val tripId: String,
    val latitude: Double,
    val longitude: Double,
    @ColumnInfo(name = "accuracy_meters") val accuracyMeters: Double,
    @ColumnInfo(name = "speed_mps") val speedMetersPerSecond: Double,
    @ColumnInfo(name = "recorded_at") val recordedAtMs: Long,
)

/** Capped diagnostic timeline. The DAO keeps only the newest 200 rows. */
@Entity(tableName = "diagnostic_events")
data class DiagnosticEventEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val level: String = LEVEL_INFO,
    val tag: String,
    val message: String,
    @ColumnInfo(name = "created_at") val createdAtMs: Long,
) {
    companion object {
        const val LEVEL_INFO = "info"
        const val LEVEL_WARN = "warn"
        const val LEVEL_ERROR = "error"
        const val MAX_ROWS = 200
    }
}

/** A Companion Device Manager association plus the user's vehicle label. */
@Entity(tableName = "paired_vehicles")
data class PairedVehicleEntity(
    @PrimaryKey @ColumnInfo(name = "mac_address") val macAddress: String,
    @ColumnInfo(name = "vehicle_name") val vehicleName: String,
    @ColumnInfo(name = "association_id") val associationId: Int? = null,
    @ColumnInfo(name = "created_at") val createdAtMs: Long,
)

@Dao
abstract class TripDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    abstract suspend fun insert(trip: LocalTripEntity)

    @Query("SELECT * FROM local_trips WHERE id = :id")
    abstract suspend fun getById(id: String): LocalTripEntity?

    @Query(
        """
        SELECT * FROM local_trips
        WHERE completed = 1
          AND sync_status = 'pending'
          AND start_lat IS NOT NULL AND start_lng IS NOT NULL
          AND end_lat IS NOT NULL AND end_lng IS NOT NULL
        ORDER BY started_at ASC
        LIMIT :limit
        """,
    )
    abstract suspend fun pendingTrips(limit: Int = 25): List<LocalTripEntity>

    @Query(
        """
        SELECT * FROM local_trips
        WHERE completed = 0
        ORDER BY started_at ASC
        """,
    )
    abstract suspend fun incompleteTrips(): List<LocalTripEntity>

    @Query("SELECT COUNT(*) FROM local_trips WHERE completed = 1 AND sync_status = 'pending'")
    abstract fun observePendingCount(): Flow<Int>

    @Query("SELECT COUNT(*) FROM local_trips WHERE completed = 1 AND sync_status = 'pending'")
    abstract suspend fun pendingCount(): Int

    @Query(
        """
        SELECT COUNT(*) FROM local_trips
        WHERE completed = 1 AND sync_status = 'pending' AND started_at < :thresholdMs
        """,
    )
    abstract suspend fun pendingCountOlderThan(thresholdMs: Long): Int

    @Query("SELECT * FROM local_trips ORDER BY started_at DESC LIMIT :limit")
    abstract fun observeRecentTrips(limit: Int = 20): Flow<List<LocalTripEntity>>

    @Query("SELECT COUNT(*) FROM local_trips WHERE completed = 0")
    abstract suspend fun incompleteCount(): Int

    @Query(
        """
        UPDATE local_trips SET
            ended_at = :endedAtMs,
            start_lat = :startLat,
            start_lng = :startLng,
            end_lat = :endLat,
            end_lng = :endLng,
            distance_miles = :distanceMiles,
            completed = 0
        WHERE id = :id
        """,
    )
    abstract suspend fun checkpoint(
        id: String,
        endedAtMs: Long,
        startLat: Double?,
        startLng: Double?,
        endLat: Double?,
        endLng: Double?,
        distanceMiles: Double,
    )

    @Query(
        """
        UPDATE local_trips SET
            ended_at = :endedAtMs,
            start_lat = :startLat,
            start_lng = :startLng,
            end_lat = :endLat,
            end_lng = :endLng,
            distance_miles = :distanceMiles,
            start_address = :startAddress,
            end_address = :endAddress,
            completed = 1,
            sync_status = 'pending',
            last_error = NULL
        WHERE id = :id
        """,
    )
    abstract suspend fun markFinalized(
        id: String,
        endedAtMs: Long,
        startLat: Double,
        startLng: Double,
        endLat: Double,
        endLng: Double,
        distanceMiles: Double,
        startAddress: String?,
        endAddress: String?,
    )

    @Query(
        """
        UPDATE local_trips SET
            start_address = :startAddress,
            end_address = :endAddress
        WHERE id = :id
        """,
    )
    abstract suspend fun updateAddresses(
        id: String,
        startAddress: String?,
        endAddress: String?,
    )

    @Query("UPDATE local_trips SET encoded_polyline = :route WHERE id = :id")
    abstract suspend fun updateRoute(id: String, route: String)

    /** Trips uploaded before the app sent routes, whose GPS fixes are still here. */
    @Query(
        """
        SELECT * FROM local_trips
        WHERE completed = 1
          AND sync_status = 'synced'
          AND encoded_polyline IS NULL
          AND (SELECT COUNT(*) FROM active_points WHERE trip_id = local_trips.id) >= 2
        ORDER BY started_at DESC
        LIMIT :limit
        """,
    )
    abstract suspend fun syncedTripsWithoutRoute(limit: Int): List<LocalTripEntity>

    @Query(
        """
        UPDATE local_trips SET
            completed = 1,
            sync_status = 'failed',
            last_error = :reason
        WHERE id = :id
        """,
    )
    abstract suspend fun markAbandoned(id: String, reason: String)

    @Query(
        """
        UPDATE local_trips SET
            sync_status = 'synced',
            synced_at = :syncedAtMs,
            last_error = NULL
        WHERE id = :id
        """,
    )
    abstract suspend fun markSynced(id: String, syncedAtMs: Long)

    @Query(
        """
        UPDATE local_trips SET
            sync_status = 'pending',
            retry_count = retry_count + 1,
            last_error = :error
        WHERE id = :id
        """,
    )
    abstract suspend fun markRetry(id: String, error: String)

    @Query(
        """
        UPDATE local_trips SET
            sync_status = 'failed',
            last_error = :error
        WHERE id = :id
        """,
    )
    abstract suspend fun markFailed(id: String, error: String)
}

@Dao
abstract class ActivePointDao {
    @Insert
    abstract suspend fun insert(point: ActivePointEntity): Long

    @Query("SELECT * FROM active_points WHERE trip_id = :tripId ORDER BY recorded_at ASC, id ASC")
    abstract suspend fun pointsForTrip(tripId: String): List<ActivePointEntity>

    @Query("SELECT * FROM active_points WHERE trip_id = :tripId ORDER BY recorded_at ASC, id ASC LIMIT 1")
    abstract suspend fun firstPoint(tripId: String): ActivePointEntity?

    @Query("SELECT * FROM active_points WHERE trip_id = :tripId ORDER BY recorded_at DESC, id DESC LIMIT 1")
    abstract suspend fun lastPoint(tripId: String): ActivePointEntity?

    @Query("SELECT COUNT(*) FROM active_points WHERE trip_id = :tripId")
    abstract suspend fun countForTrip(tripId: String): Int

    @Query("SELECT MAX(recorded_at) FROM active_points WHERE trip_id = :tripId")
    abstract suspend fun lastRecordedAt(tripId: String): Long?

    @Query("DELETE FROM active_points WHERE trip_id = :tripId")
    abstract suspend fun deleteForTrip(tripId: String)
}

@Dao
abstract class DiagnosticEventDao {
    @Insert
    abstract suspend fun insert(event: DiagnosticEventEntity)

    @Query("SELECT * FROM diagnostic_events ORDER BY id DESC LIMIT :limit")
    abstract fun observeRecent(limit: Int = DiagnosticEventEntity.MAX_ROWS): Flow<List<DiagnosticEventEntity>>

    @Query("SELECT * FROM diagnostic_events ORDER BY id DESC LIMIT :limit")
    abstract suspend fun recent(limit: Int = DiagnosticEventEntity.MAX_ROWS): List<DiagnosticEventEntity>

    @Query(
        """
        DELETE FROM diagnostic_events
        WHERE id NOT IN (
            SELECT id FROM diagnostic_events ORDER BY id DESC LIMIT :limit
        )
        """,
    )
    abstract suspend fun pruneTo(limit: Int)

    @Transaction
    open suspend fun record(event: DiagnosticEventEntity) {
        insert(event)
        pruneTo(DiagnosticEventEntity.MAX_ROWS)
    }
}

@Dao
abstract class PairedVehicleDao {
    @Upsert
    abstract suspend fun upsert(vehicle: PairedVehicleEntity)

    @Query("SELECT * FROM paired_vehicles ORDER BY vehicle_name ASC")
    abstract fun observeAll(): Flow<List<PairedVehicleEntity>>

    @Query("SELECT * FROM paired_vehicles ORDER BY vehicle_name ASC")
    abstract suspend fun allOnce(): List<PairedVehicleEntity>

    @Query("SELECT * FROM paired_vehicles WHERE mac_address = :mac")
    abstract suspend fun getByMac(mac: String): PairedVehicleEntity?

    @Query("DELETE FROM paired_vehicles WHERE mac_address = :mac")
    abstract suspend fun delete(mac: String)
}

@Database(
    entities = [
        LocalTripEntity::class,
        ActivePointEntity::class,
        DiagnosticEventEntity::class,
        PairedVehicleEntity::class,
    ],
    version = 1,
    exportSchema = false,
)
abstract class LocalDb : RoomDatabase() {
    abstract fun tripDao(): TripDao

    abstract fun activePointDao(): ActivePointDao

    abstract fun diagnosticEventDao(): DiagnosticEventDao

    abstract fun pairedVehicleDao(): PairedVehicleDao

    companion object {
        @Volatile
        private var instance: LocalDb? = null

        fun get(context: Context): LocalDb =
            instance ?: synchronized(this) {
                instance ?: create(context.applicationContext).also { instance = it }
            }

        private fun create(context: Context): LocalDb {
            val passphrase = DatabaseKeyManager(context).getOrCreatePassphrase()
            val databaseFile = context.getDatabasePath(LocalDbEncryption.DATABASE_NAME)
            LocalDbMigrator(databaseFile, passphrase).migrateIfNeeded()
            return Room.databaseBuilder(
                context,
                LocalDb::class.java,
                LocalDbEncryption.DATABASE_NAME,
            )
                .openHelperFactory(
                    SupportOpenHelperFactory(passphrase.toByteArray(Charsets.UTF_8)),
                )
                .build()
        }
    }
}
