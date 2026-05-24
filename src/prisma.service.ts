import { Injectable, OnModuleInit } from '@nestjs/common'

import type { DefectStatus } from './common/constants/defect-status.constants'
import type { GlobalRole } from './common/constants/roles.constants'

interface CountArgs {
	where?: Record<string, unknown>
}

interface DeleteArgs {
	where: {
		id: string
	}
}

interface FindUniqueArgs {
	include?: Record<string, unknown>
	where: Record<string, string>
}

interface GroupByArgs {
	_count?: Record<string, boolean>
	by: string[]
	where?: Record<string, unknown>
}

interface UpdateArgs<TData extends Record<string, unknown>> {
	data: Partial<TData>
	where: {
		id: string
	}
}

interface CreateArgs<TData extends Record<string, unknown>> {
	data: TData
}

export interface ProjectSummaryRecord {
	id: string
	name: string
}

export interface UserWriteData extends Record<string, unknown> {
	email: string
	name: string
	password: string
	role?: GlobalRole
}

export interface UserRecord extends UserWriteData {
	id: string
	projectsOwned?: ProjectSummaryRecord[]
	role: GlobalRole
}

export interface DefectStatusCountRecord {
	_count: {
		id: number
	}
	status: DefectStatus
}

interface UserDelegate {
	create(args: CreateArgs<UserWriteData>): Promise<UserRecord>
	delete(args: DeleteArgs): Promise<UserRecord>
	findUnique(args: FindUniqueArgs): Promise<UserRecord | null>
	update(args: UpdateArgs<UserWriteData>): Promise<UserRecord>
}

interface DefectDelegate {
	count(args: CountArgs): Promise<number>
	groupBy(args: GroupByArgs): Promise<DefectStatusCountRecord[]>
}

interface ProjectUserDelegate {
	count(args: CountArgs): Promise<number>
}

@Injectable()
export class PrismaService implements OnModuleInit {
	readonly defect = createUnavailableDelegate<DefectDelegate>('defect')
	readonly projectUser =
		createUnavailableDelegate<ProjectUserDelegate>('projectUser')
	readonly user = createUnavailableDelegate<UserDelegate>('user')

	async onModuleInit() {
		await this.$connect()
	}

	$connect(): Promise<void> {
		return Promise.resolve()
	}

	$disconnect(): Promise<void> {
		return Promise.resolve()
	}
}

function createUnavailableDelegate<TDelegate extends object>(
	modelName: string
): TDelegate {
	return new Proxy(
		{},
		{
			get: () => (): Promise<never> =>
				Promise.reject(
					new Error(
						`Prisma model "${modelName}" is not wired in the TASK-001 foundation skeleton.`
					)
				)
		}
	) as TDelegate
}
