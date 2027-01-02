import React from 'react';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { RoleTabs } from './RoleTabs';
import { JobDetailScreen } from '../screens/jobs/JobDetailScreen';
import { TeamOverviewScreen } from '../screens/admin/TeamOverviewScreen';
import { CompaniesListScreen } from '../screens/admin/CompaniesListScreen';
import { CompanyDetailScreen } from '../screens/admin/CompanyDetailScreen';
import { GroupsListScreen } from '../screens/admin/GroupsListScreen';
import { BookingDetailScreen } from '../screens/bookings/BookingDetailScreen';
import { CreateBookingScreen } from '../screens/bookings/CreateBookingScreen';
import { NotificationsScreen } from '../screens/notifications/NotificationsScreen';
import { ProfileScreen } from '../screens/profile/ProfileScreen';
import { ChangePasswordScreen } from '../screens/profile/ChangePasswordScreen';
import { HelpdeskHomeScreen } from '../helpdesk/screens/HelpdeskHomeScreen';
import { HelpdeskNewTicketScreen } from '../helpdesk/screens/HelpdeskNewTicketScreen';
import { HelpdeskTicketScreen } from '../helpdesk/screens/HelpdeskTicketScreen';
import { HelpdeskDeskScreen } from '../helpdesk/screens/HelpdeskDeskScreen';
import { HelpdeskPushBridge } from '../helpdesk/HelpdeskPushBridge';
import { PushBridge } from '../reminders-engine/PushBridge';
import { StaffLeaveScreen } from '../screens/staffLeave/StaffLeaveScreen';
import { StaffLeaveApplyScreen } from '../screens/staffLeave/StaffLeaveApplyScreen';
import { StaffLeaveRequestScreen } from '../screens/staffLeave/StaffLeaveRequestScreen';
import { FeedbackTicketsPage } from '../feedback/FeedbackTicketsTab';
import { MyPerformanceScreen } from '../screens/technician/MyPerformanceScreen';
import { ServiceCardsScreen } from '../screens/technician/ServiceCardsScreen';
import { EmployeeReferenceScreen, NewLeadScreen } from '../staffForms/StaffFormScreens';
import { ServiceCardReminder } from '../screens/technician/ServiceCardReminder';
import { TeamCardsScreen } from '../screens/supervisor/TeamCardsScreen';
import { TeamCardReviewScreen } from '../screens/supervisor/TeamCardReviewScreen';
import { ApprovalsScreen } from '../screens/supervisor/ApprovalsScreen';
import { SiteVisitStartScreen } from '../screens/supervisor/SiteVisitStartScreen';
import { SiteVisitScreen } from '../screens/supervisor/SiteVisitScreen';
import { MyShiftsScreen } from '../screens/supervisor/MyShiftsScreen';
import { MySiteVisitsScreen } from '../screens/supervisor/MySiteVisitsScreen';
import { SiteVisitDetailScreen } from '../screens/supervisor/SiteVisitDetailScreen';
import { MyLeaveScreen } from '../screens/leave/MyLeaveScreen';
import { ApplyLeaveScreen } from '../screens/leave/ApplyLeaveScreen';
import { LeaveRequestsScreen } from '../screens/leave/LeaveRequestsScreen';
import { ReferEarnScreen } from '../screens/referrals/ReferEarnScreen';
import { ReferEmployeeScreen } from '../screens/referrals/ReferEmployeeScreen';
import { ReferBusinessScreen } from '../screens/referrals/ReferBusinessScreen';
import { LeaveRequestScreen } from '../screens/leave/LeaveRequestScreen';
import { ComplaintsScreen } from '../screens/complaints/ComplaintsScreen';
import { ComplaintScreen } from '../screens/complaints/ComplaintScreen';
import { FeedbackSummaryScreen } from '../screens/technicianFeedback/FeedbackSummaryScreen';
import { TechnicianFeedbackScreen } from '../screens/technicianFeedback/TechnicianFeedbackScreen';
import { colors } from '../theme';
import type { AuthenticatedStackParamList } from './types';

const Stack = createNativeStackNavigator<AuthenticatedStackParamList>();

/** The role's apps, plus the listener that opens a Helpdesk ticket when its push is tapped. */
function TabsRoot() {
  return (
    <>
      <RoleTabs />
      <HelpdeskPushBridge />
      {/* Registers the phone for pushes, and shows / opens the leave ones, for every role. */}
      <PushBridge />
      {/* Technicians: pending monthly service cards (shows nothing for other roles). */}
      <ServiceCardReminder />
    </>
  );
}

/**
 * The whole signed-in app is one stack: the role-appropriate tab navigator
 * (RoleTabs) plus the handful of screens any tab can push into. This is
 * what lets a technician's visit card, a supervisor's job list, and an
 * admin's job list all open the exact same JobDetail screen.
 */
export function AuthenticatedNavigator() {
  return (
    <Stack.Navigator
      screenOptions={{
        headerStyle: { backgroundColor: colors.surface },
        headerTintColor: colors.primary,
        headerTitleStyle: { color: colors.textPrimary },
        headerShadowVisible: false,
      }}
    >
      <Stack.Screen name="Tabs" component={TabsRoot} options={{ headerShown: false }} />
      {/* Own custom gradient header (back button + title, built into the hero) - see JobDetailScreen. */}
      <Stack.Screen name="JobDetail" component={JobDetailScreen} options={{ headerShown: false }} />
      <Stack.Screen
        name="TeamOverview"
        component={TeamOverviewScreen}
        options={{ title: 'Supervisors & technicians' }}
      />
      <Stack.Screen name="Companies" component={CompaniesListScreen} options={{ title: 'Companies' }} />
      <Stack.Screen
        name="CompanyDetail"
        component={CompanyDetailScreen}
        options={({ route }) => ({ title: route.params.companyName })}
      />
      <Stack.Screen name="Groups" component={GroupsListScreen} options={{ title: 'Groups' }} />
      <Stack.Screen
        name="BookingDetail"
        component={BookingDetailScreen}
        options={{ title: 'Booking details' }}
      />
      <Stack.Screen
        name="CreateBooking"
        component={CreateBookingScreen}
        options={{ title: 'New booking' }}
      />
      <Stack.Screen
        name="Notifications"
        component={NotificationsScreen}
        options={{ title: 'Notifications' }}
      />
      <Stack.Screen name="Profile" component={ProfileScreen} options={{ title: 'Profile' }} />
      {/* Feedback tickets opened from "More" (the list has its own header with a back arrow). */}
      <Stack.Screen name="FeedbackTickets" component={FeedbackTicketsPage} options={{ headerShown: false }} />
      <Stack.Screen
        name="ChangePassword"
        component={ChangePasswordScreen}
        options={{ title: 'Change password' }}
      />
      {/* Help & Support - own headers (helpdesk/screens). Opened from every app's Profile / More. */}
      <Stack.Screen name="Helpdesk" component={HelpdeskHomeScreen} options={{ headerShown: false }} />
      <Stack.Screen name="HelpdeskNew" component={HelpdeskNewTicketScreen} options={{ headerShown: false, animation: 'slide_from_bottom' }} />
      <Stack.Screen name="HelpdeskTicket" component={HelpdeskTicketScreen} options={{ headerShown: false }} />
      <Stack.Screen name="HelpdeskDesk" component={HelpdeskDeskScreen} options={{ headerShown: false }} />
      {/* Technician: level / badges (also the Performance tab). */}
      <Stack.Screen name="MyPerformance" component={MyPerformanceScreen} options={{ title: 'Performance' }} />
      {/* Technician: monthly signed service cards (opened from More and the pending-cards reminder). */}
      <Stack.Screen name="ServiceCards" component={ServiceCardsScreen} options={{ title: 'Service cards' }} />
      {/* Every staff login's More: refer someone for work / bring a new customer (app-only forms for now). */}
      <Stack.Screen name="StaffEmployeeReference" component={EmployeeReferenceScreen} options={{ title: 'Employee reference' }} />
      <Stack.Screen name="StaffNewLead" component={NewLeadScreen} options={{ title: 'New lead' }} />
      {/* Supervisor: team service cards, visit approvals, site visits (opened from Home). */}
      <Stack.Screen name="TeamCards" component={TeamCardsScreen} options={{ title: 'Service cards' }} />
      <Stack.Screen name="TeamCardReview" component={TeamCardReviewScreen} options={{ title: 'Review card' }} />
      <Stack.Screen name="Approvals" component={ApprovalsScreen} options={{ title: 'Approvals' }} />
      <Stack.Screen name="SiteVisitStart" component={SiteVisitStartScreen} options={{ title: 'Start site visit' }} />
      <Stack.Screen name="SiteVisit" component={SiteVisitScreen} options={{ title: 'Site visit' }} />
      <Stack.Screen name="MyShifts" component={MyShiftsScreen} options={{ headerShown: false }} />
      <Stack.Screen name="MySiteVisits" component={MySiteVisitsScreen} options={{ title: 'My site visits' }} />
      <Stack.Screen name="SiteVisitDetail" component={SiteVisitDetailScreen} options={{ title: 'Site visit' }} />
      {/* Leave: the technician applies (from More); the supervisor and the operations team decide (from Home). */}
      <Stack.Screen name="MyLeave" component={MyLeaveScreen} options={{ headerShown: false }} />
      <Stack.Screen name="ApplyLeave" component={ApplyLeaveScreen} options={{ headerShown: false }} />
      <Stack.Screen name="LeaveRequests" component={LeaveRequestsScreen} options={{ headerShown: false }} />
      <Stack.Screen name="LeaveRequest" component={LeaveRequestScreen} getId={({ params }) => params.leaveId} options={{ headerShown: false }} />
      {/* Staff leave: every other staff login, up their reporting line (from Profile / More). */}
      <Stack.Screen name="StaffLeave" component={StaffLeaveScreen} options={{ headerShown: false }} />
      <Stack.Screen name="StaffLeaveApply" component={StaffLeaveApplyScreen} options={{ headerShown: false }} />
      <Stack.Screen name="StaffLeaveRequest" component={StaffLeaveRequestScreen} getId={({ params }) => params.leaveId} options={{ headerShown: false }} />
      {/* Complaints from site visits: the supervisor reads their own; the operations team acts on them. */}
      <Stack.Screen name="Complaints" component={ComplaintsScreen} options={{ title: 'Complaints' }} />
      <Stack.Screen name="Complaint" component={ComplaintScreen} options={{ title: 'Complaint' }} />
      {/* Feedback on technicians: the supervisor gives it from Team; the operations team reads it. */}
      <Stack.Screen name="TechnicianFeedback" component={TechnicianFeedbackScreen} options={{ headerShown: false }} />
      <Stack.Screen name="FeedbackSummary" component={FeedbackSummaryScreen} options={{ title: 'Technician feedback' }} />
      {/* Refer & Earn: technician and supervisor (from More); other staff have it on the website. */}
      <Stack.Screen name="ReferEarn" component={ReferEarnScreen} options={{ title: 'Refer & Earn' }} />
      <Stack.Screen name="ReferEmployee" component={ReferEmployeeScreen} options={{ title: 'Employee referral' }} />
      <Stack.Screen name="ReferBusiness" component={ReferBusinessScreen} options={{ title: 'Business referral' }} />
    </Stack.Navigator>
  );
}
