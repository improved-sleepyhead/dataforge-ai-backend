import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common'
import { PrismaClient } from '@prisma/client'

import type { DefectStatus } from '../common/constants/defect-status.constants'
import type { GlobalRole } from '../common/constants/roles.constants'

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

export type DefectStatusCountRecord = {
	_count: {
		id: number
	}
	status: DefectStatus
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

interface PrismaLifecycle {
	$connect(): Promise<void>
	$disconnect(): Promise<void>
}

@Injectable()
export class PrismaService
	extends PrismaClient
	implements OnModuleInit, OnModuleDestroy
{
	declare readonly defect: DefectDelegate
	declare readonly projectUser: ProjectUserDelegate
	declare readonly user: UserDelegate

	async onModuleInit(): Promise<void> {
		await (this as unknown as PrismaLifecycle).$connect()
	}

	async onModuleDestroy(): Promise<void> {
		await (this as unknown as PrismaLifecycle).$disconnect()
	}
}
